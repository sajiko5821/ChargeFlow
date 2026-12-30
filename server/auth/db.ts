import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { AuthConfig } from './config.js';
import { hashPassword } from './password.js';
import { logger } from '../logger.js';

export type AuthMethod = 'local' | 'oidc';

export interface AuthUserRecord {
    id: string;
    username: string | null;
    email: string | null;
    display_name: string;
    password_hash: string | null;
    oidc_issuer: string | null;
    oidc_subject: string | null;
    role: string;
    created_at: string;
    updated_at: string;
}

export interface AuthSessionRecord {
    token_hash: string;
    user_id: string;
    auth_method: AuthMethod;
    id_token: string | null;
    created_at: string;
    expires_at: string;
    last_seen_at: string;
}

export interface OidcStateRecord {
    state: string;
    nonce: string;
    code_verifier: string;
    return_to: string;
    created_at: string;
    expires_at: string;
}

export interface PublicAuthUser {
    id: string;
    username: string | null;
    email: string | null;
    displayName: string;
    authMethod: AuthMethod;
}

export function toPublicAuthUser(user: AuthUserRecord, authMethod: AuthMethod): PublicAuthUser {
    return {
        id: user.id,
        username: user.username,
        email: user.email,
        displayName: user.display_name || user.username || user.email || 'User',
        authMethod,
    };
}

export function initAuthTables(db: Database.Database): void {
    db.pragma('foreign_keys = ON');

    db.exec(`
        CREATE TABLE IF NOT EXISTS auth_user (
            id TEXT PRIMARY KEY,
            username TEXT UNIQUE COLLATE NOCASE,
            email TEXT COLLATE NOCASE,
            display_name TEXT NOT NULL DEFAULT '',
            password_hash TEXT,
            oidc_issuer TEXT,
            oidc_subject TEXT,
            role TEXT NOT NULL DEFAULT 'admin',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(oidc_issuer, oidc_subject)
        );
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS auth_session (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            auth_method TEXT NOT NULL,
            id_token TEXT,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            last_seen_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES auth_user(id) ON DELETE CASCADE
        );
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS auth_oidc_state (
            state TEXT PRIMARY KEY,
            nonce TEXT NOT NULL,
            code_verifier TEXT NOT NULL,
            return_to TEXT NOT NULL DEFAULT '/charging',
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );
    `);

    db.exec(`
        CREATE INDEX IF NOT EXISTS idx_auth_session_expires ON auth_session(expires_at);
        CREATE INDEX IF NOT EXISTS idx_auth_session_user ON auth_session(user_id);
        CREATE INDEX IF NOT EXISTS idx_auth_oidc_state_expires ON auth_oidc_state(expires_at);
    `);
}

export function countUsers(db: Database.Database): number {
    const row = db.prepare('SELECT COUNT(*) AS count FROM auth_user').get() as { count: number };
    return Number(row.count);
}

export function countLocalUsers(db: Database.Database): number {
    const row = db.prepare('SELECT COUNT(*) AS count FROM auth_user WHERE password_hash IS NOT NULL').get() as { count: number };
    return Number(row.count);
}

export function findLocalUserByIdentifier(db: Database.Database, identifier: string): AuthUserRecord | null {
    const trimmed = identifier.trim();
    if (!trimmed) return null;
    const row = db
        .prepare(
            `SELECT id, username, email, display_name, password_hash, oidc_issuer, oidc_subject, role, created_at, updated_at
             FROM auth_user
             WHERE (username = ? OR email = ?) AND password_hash IS NOT NULL
             LIMIT 1`
        )
        .get(trimmed, trimmed) as AuthUserRecord | undefined;
    return row ?? null;
}

export function findUserById(db: Database.Database, id: string): AuthUserRecord | null {
    const row = db
        .prepare(
            `SELECT id, username, email, display_name, password_hash, oidc_issuer, oidc_subject, role, created_at, updated_at
             FROM auth_user
             WHERE id = ?
             LIMIT 1`
        )
        .get(id) as AuthUserRecord | undefined;
    return row ?? null;
}

export interface CreateLocalUserInput {
    username: string;
    email?: string | null;
    displayName?: string;
    passwordHash: string;
}

export function createLocalUser(db: Database.Database, input: CreateLocalUserInput): AuthUserRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    const username = input.username.trim();
    const email = input.email?.trim() || null;
    const displayName = input.displayName?.trim() || username;

    db.prepare(
        `INSERT INTO auth_user (id, username, email, display_name, password_hash, oidc_issuer, oidc_subject, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, 'admin', ?, ?)`
    ).run(id, username, email, displayName, input.passwordHash, now, now);

    return {
        id,
        username,
        email,
        display_name: displayName,
        password_hash: input.passwordHash,
        oidc_issuer: null,
        oidc_subject: null,
        role: 'admin',
        created_at: now,
        updated_at: now,
    };
}

export function createFirstLocalUserAtomic(db: Database.Database, input: CreateLocalUserInput): AuthUserRecord | null {
    const runTx = db.transaction((data: CreateLocalUserInput): AuthUserRecord | null => {
        if (countUsers(db) > 0) {
            return null;
        }
        return createLocalUser(db, data);
    });
    return runTx(input);
}

export function updateUserPassword(db: Database.Database, userId: string, passwordHash: string): void {
    const now = new Date().toISOString();
    db.prepare('UPDATE auth_user SET password_hash = ?, updated_at = ? WHERE id = ?').run(passwordHash, now, userId);
}

export interface UpsertOidcUserInput {
    issuer: string;
    subject: string;
    email?: string | null;
    displayName?: string;
    username?: string | null;
}

export function upsertOidcUser(db: Database.Database, input: UpsertOidcUserInput): AuthUserRecord {
    const runTx = db.transaction((data: UpsertOidcUserInput): AuthUserRecord => {
        const now = new Date().toISOString();
        const existing = db
            .prepare(
                `SELECT id, username, email, display_name, password_hash, oidc_issuer, oidc_subject, role, created_at, updated_at
                 FROM auth_user
                 WHERE oidc_issuer = ? AND oidc_subject = ?
                 LIMIT 1`
            )
            .get(data.issuer, data.subject) as AuthUserRecord | undefined;

        const email = data.email?.trim() || null;
        const displayName = data.displayName?.trim() || email || data.username?.trim() || data.subject;

        if (existing) {
            db.prepare(
                `UPDATE auth_user
                 SET email = ?, display_name = ?, updated_at = ?
                 WHERE id = ?`
            ).run(email ?? existing.email, displayName, now, existing.id);

            return {
                ...existing,
                email: email ?? existing.email,
                display_name: displayName,
                updated_at: now,
            };
        }

        let safeUsername: string | null = data.username?.trim() || null;
        if (safeUsername) {
            const usernameConflict = db
                .prepare('SELECT 1 FROM auth_user WHERE username = ? LIMIT 1')
                .get(safeUsername) as Record<string, unknown> | undefined;
            if (usernameConflict) {
                safeUsername = null;
            }
        }

        const id = randomUUID();
        db.prepare(
            `INSERT INTO auth_user (id, username, email, display_name, password_hash, oidc_issuer, oidc_subject, role, created_at, updated_at)
             VALUES (?, ?, ?, ?, NULL, ?, ?, 'admin', ?, ?)`
        ).run(id, safeUsername, email, displayName, data.issuer, data.subject, now, now);

        return {
            id,
            username: safeUsername,
            email,
            display_name: displayName,
            password_hash: null,
            oidc_issuer: data.issuer,
            oidc_subject: data.subject,
            role: 'admin',
            created_at: now,
            updated_at: now,
        };
    });

    return runTx(input);
}

export function saveOidcState(
    db: Database.Database,
    record: { state: string; nonce: string; codeVerifier: string; returnTo: string; ttlMs?: number }
): void {
    const now = Date.now();
    const ttlMs = record.ttlMs ?? 10 * 60 * 1000;
    db.prepare(
        `INSERT INTO auth_oidc_state (state, nonce, code_verifier, return_to, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
        record.state,
        record.nonce,
        record.codeVerifier,
        record.returnTo,
        new Date(now).toISOString(),
        new Date(now + ttlMs).toISOString()
    );
}

export function consumeOidcState(db: Database.Database, state: string): OidcStateRecord | null {
    const runTx = db.transaction((stateValue: string): OidcStateRecord | null => {
        const row = db
            .prepare(
                `SELECT state, nonce, code_verifier, return_to, created_at, expires_at
                 FROM auth_oidc_state
                 WHERE state = ?
                 LIMIT 1`
            )
            .get(stateValue) as OidcStateRecord | undefined;

        if (!row) {
            return null;
        }

        db.prepare('DELETE FROM auth_oidc_state WHERE state = ?').run(stateValue);

        if (Date.parse(row.expires_at) <= Date.now()) {
            return null;
        }

        return row;
    });

    return runTx(state);
}

export function cleanupExpiredAuthRecords(db: Database.Database): void {
    const nowIso = new Date().toISOString();
    const sessionsDeleted = db.prepare('DELETE FROM auth_session WHERE expires_at <= ?').run(nowIso).changes;
    const statesDeleted = db.prepare('DELETE FROM auth_oidc_state WHERE expires_at <= ?').run(nowIso).changes;

    if (sessionsDeleted > 0 || statesDeleted > 0) {
        logger.debug('auth', 'Cleaned up expired auth records', {
            sessionsDeleted,
            statesDeleted,
        });
    }
}

export async function bootstrapAdminUser(db: Database.Database, config: AuthConfig): Promise<void> {
    if (!config.enabled || !config.localEnabled || !config.adminUsername || !config.adminPassword) {
        return;
    }

    if (countLocalUsers(db) > 0) {
        return;
    }

    const passwordHash = await hashPassword(config.adminPassword);
    const createBootstrapLocalUserAtomic = db.transaction((data: CreateLocalUserInput): AuthUserRecord | null => {
        if (countLocalUsers(db) > 0) {
            return null;
        }
        return createLocalUser(db, data);
    });
    const created = createBootstrapLocalUserAtomic({
        username: config.adminUsername,
        email: config.adminEmail || null,
        displayName: config.adminUsername,
        passwordHash,
    });

    if (created) {
        logger.info('auth', 'Bootstrapped initial local admin user from environment', {
            username: created.username,
        });
    }
}
