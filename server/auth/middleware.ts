import type express from 'express';
import type Database from 'better-sqlite3';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { AuthConfig } from './config.js';
import type { AuthMethod, PublicAuthUser } from './db.js';
import { getSessionFromRequest } from './sessions.js';
import { logger } from '../logger.js';

export interface RequestAuthContext {
    method: 'session' | 'api_key';
    user: PublicAuthUser | null;
    sessionTokenHash?: string;
    sessionAuthMethod?: AuthMethod;
    idToken?: string | null;
}

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Request {
            auth?: RequestAuthContext;
        }
    }
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function sha256Buffer(value: string): Buffer {
    return createHash('sha256').update(value).digest();
}

export function extractBearerToken(req: express.Request): string | null {
    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string') {
        return null;
    }
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    return match ? match[1].trim() : null;
}

export function isValidApiKey(providedToken: string, config: AuthConfig): boolean {
    if (!config.apiKey) {
        return false;
    }
    const providedHash = sha256Buffer(providedToken);
    const expectedHash = sha256Buffer(config.apiKey);
    return timingSafeEqual(providedHash, expectedHash);
}

export function verifyCsrf(req: express.Request, config: AuthConfig): boolean {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
        return true;
    }

    const secFetchSite = req.headers['sec-fetch-site'];
    if (typeof secFetchSite === 'string' && secFetchSite.length > 0) {
        if (secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
            return false;
        }
    }

    const allowedOrigins = new Set<string>();
    const host = req.get('host');
    if (host) {
        allowedOrigins.add(`${req.protocol}://${host}`);
    }
    if (config.appUrl) {
        try {
            allowedOrigins.add(new URL(config.appUrl).origin);
        } catch {
            // Ignore malformed APP_URL (already validated at startup)
        }
    }

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.length > 0) {
        return allowedOrigins.has(originHeader);
    }

    const refererHeader = req.headers.referer;
    if (typeof refererHeader === 'string' && refererHeader.length > 0) {
        try {
            return allowedOrigins.has(new URL(refererHeader).origin);
        } catch {
            return false;
        }
    }

    return true;
}

export function createRequireAuthMiddleware(db: Database.Database, config: AuthConfig): express.RequestHandler {
    return (req, res, next) => {
        if (!config.enabled) {
            next();
            return;
        }

        const bearerToken = extractBearerToken(req);
        if (bearerToken !== null) {
            if (isValidApiKey(bearerToken, config)) {
                req.auth = {
                    method: 'api_key',
                    user: null,
                };
                next();
                return;
            }
            res.status(401).json({ error: 'Invalid API key' });
            return;
        }

        const session = getSessionFromRequest(db, req, config);
        if (!session) {
            res.status(401).json({ error: 'Authentication required' });
            return;
        }

        if (!verifyCsrf(req, config)) {
            logger.warn('auth', 'Blocked cross-origin mutating request (CSRF check failed)', {
                method: req.method,
                path: req.path,
                origin: req.headers.origin,
                secFetchSite: req.headers['sec-fetch-site'],
                ip: req.ip,
            });
            res.status(403).json({ error: 'Forbidden' });
            return;
        }

        req.auth = {
            method: 'session',
            user: session.user,
            sessionTokenHash: session.tokenHash,
            sessionAuthMethod: session.authMethod,
            idToken: session.idToken,
        };
        next();
    };
}
