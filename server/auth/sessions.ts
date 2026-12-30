import type express from 'express';
import type Database from 'better-sqlite3';
import { createHash, randomBytes } from 'node:crypto';
import type { AuthConfig } from './config.js';
import type { AuthMethod, AuthUserRecord, PublicAuthUser } from './db.js';
import { toPublicAuthUser } from './db.js';

const LAST_SEEN_UPDATE_INTERVAL_MS = 5 * 60 * 1000;

export interface ActiveSession {
    user: PublicAuthUser;
    authMethod: AuthMethod;
    tokenHash: string;
    idToken: string | null;
    expiresAt: string;
}

export interface CreatedSession {
    rawToken: string;
    tokenHash: string;
    expiresAt: string;
}

export function hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
    const cookies: Record<string, string> = {};
    if (!cookieHeader) return cookies;

    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
        const eqIndex = pair.indexOf('=');
        if (eqIndex === -1) continue;
        const rawKey = pair.slice(0, eqIndex).trim();
        const rawValue = pair.slice(eqIndex + 1).trim();
        if (!rawKey) continue;
        try {
            cookies[rawKey] = decodeURIComponent(rawValue);
        } catch {
            cookies[rawKey] = rawValue;
        }
    }
    return cookies;
}

export function resolveCookieSecure(req: express.Request, config: AuthConfig): boolean {
    if (config.cookieSecure === 'true') return true;
    if (config.cookieSecure === 'false') return false;
    return req.protocol === 'https';
}

export function createSession(
    db: Database.Database,
    config: AuthConfig,
    input: { userId: string; authMethod: AuthMethod; idToken?: string | null }
): CreatedSession {
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const expiresAt = new Date(now + config.sessionTtlHours * 60 * 60 * 1000).toISOString();

    db.prepare(
        `INSERT INTO auth_session (token_hash, user_id, auth_method, id_token, created_at, expires_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(tokenHash, input.userId, input.authMethod, input.idToken ?? null, nowIso, expiresAt, nowIso);

    return { rawToken, tokenHash, expiresAt };
}

export function setSessionCookie(req: express.Request, res: express.Response, config: AuthConfig, rawToken: string): void {
    res.cookie(config.cookieName, rawToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: resolveCookieSecure(req, config),
        path: '/',
        maxAge: config.sessionTtlHours * 60 * 60 * 1000,
    });
}

export function clearSessionCookie(req: express.Request, res: express.Response, config: AuthConfig): void {
    res.clearCookie(config.cookieName, {
        httpOnly: true,
        sameSite: 'lax',
        secure: resolveCookieSecure(req, config),
        path: '/',
    });
}

interface SessionJoinRow extends AuthUserRecord {
    token_hash: string;
    auth_method: string;
    id_token: string | null;
    expires_at: string;
    last_seen_at: string;
}

export function getSessionFromRequest(
    db: Database.Database,
    req: express.Request,
    config: AuthConfig
): ActiveSession | null {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[config.cookieName];
    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
        return null;
    }

    const tokenHash = hashToken(rawToken);
    const row = db
        .prepare(
            `SELECT
                s.token_hash,
                s.auth_method,
                s.id_token,
                s.expires_at,
                s.last_seen_at,
                u.id,
                u.username,
                u.email,
                u.display_name,
                u.password_hash,
                u.oidc_issuer,
                u.oidc_subject,
                u.role,
                u.created_at,
                u.updated_at
             FROM auth_session s
             INNER JOIN auth_user u ON u.id = s.user_id
             WHERE s.token_hash = ?
             LIMIT 1`
        )
        .get(tokenHash) as SessionJoinRow | undefined;

    if (!row) {
        return null;
    }

    const now = Date.now();
    if (Date.parse(row.expires_at) <= now) {
        deleteSessionByTokenHash(db, tokenHash);
        return null;
    }

    const lastSeenMs = Date.parse(row.last_seen_at);
    if (!Number.isFinite(lastSeenMs) || now - lastSeenMs >= LAST_SEEN_UPDATE_INTERVAL_MS) {
        db.prepare('UPDATE auth_session SET last_seen_at = ? WHERE token_hash = ?').run(new Date(now).toISOString(), tokenHash);
    }

    const authMethod: AuthMethod = row.auth_method === 'oidc' ? 'oidc' : 'local';
    return {
        user: toPublicAuthUser(row, authMethod),
        authMethod,
        tokenHash: row.token_hash,
        idToken: row.id_token,
        expiresAt: row.expires_at,
    };
}

export function deleteSessionByTokenHash(db: Database.Database, tokenHash: string): void {
    db.prepare('DELETE FROM auth_session WHERE token_hash = ?').run(tokenHash);
}

export function deleteAllUserSessions(db: Database.Database, userId: string): void {
    db.prepare('DELETE FROM auth_session WHERE user_id = ?').run(userId);
}

export function deleteOtherUserSessions(db: Database.Database, userId: string, keepTokenHash: string): void {
    db.prepare('DELETE FROM auth_session WHERE user_id = ? AND token_hash != ?').run(userId, keepTokenHash);
}
