import express from 'express';
import rateLimit from 'express-rate-limit';
import type Database from 'better-sqlite3';
import type { AuthConfig } from './config.js';
import {
    countUsers,
    createFirstLocalUserAtomic,
    findLocalUserByIdentifier,
    findUserById,
    toPublicAuthUser,
    updateUserPassword,
} from './db.js';
import {
    hashPassword,
    validatePasswordStrength,
    verifyPassword,
    verifyPasswordConstantTime,
} from './password.js';
import {
    clearSessionCookie,
    createSession,
    deleteAllUserSessions,
    deleteSessionByTokenHash,
    getSessionFromRequest,
    setSessionCookie,
} from './sessions.js';
import {
    OidcFlowError,
    buildOidcLogoutUrl,
    handleOidcCallback,
    startOidcLogin,
} from './oidc.js';
import { extractBearerToken, isValidApiKey, verifyCsrf } from './middleware.js';
import { logger } from '../logger.js';

const USERNAME_REGEX = /^[a-zA-Z0-9._@-]{3,64}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createAuthRouter(db: Database.Database, config: AuthConfig, isProduction: boolean): express.Router {
    const router = express.Router();

    const loginLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: config.rateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
        handler: (req, res) => {
            logger.warn('auth', 'Auth rate limit exceeded', {
                method: req.method,
                path: req.path,
                ip: req.ip,
            });
            res.status(429).json({ error: 'Too many authentication attempts, please try again later.' });
        },
    });

    const oidcLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: Math.max(config.rateLimitMax * 2, 30),
        standardHeaders: true,
        legacyHeaders: false,
        handler: (req, res) => {
            logger.warn('auth', 'OIDC rate limit exceeded', {
                method: req.method,
                path: req.path,
                ip: req.ip,
            });
            res.status(429).json({ error: 'Too many authentication requests, please try again later.' });
        },
    });

    router.get('/status', (req, res) => {
        if (!config.enabled) {
            res.json({
                authEnabled: false,
                authenticated: true,
                needsSetup: false,
                localEnabled: false,
                oidcEnabled: false,
                oidcDisplayName: '',
                oidcAutoRedirect: false,
                user: null,
            });
            return;
        }

        const bearerToken = extractBearerToken(req);
        const apiKeyAuthenticated = bearerToken !== null && isValidApiKey(bearerToken, config);
        const session = apiKeyAuthenticated ? null : getSessionFromRequest(db, req, config);
        const authenticated = apiKeyAuthenticated || session !== null;
        const needsSetup = config.localEnabled && countUsers(db) === 0;

        res.json({
            authEnabled: true,
            authenticated,
            needsSetup,
            localEnabled: config.localEnabled,
            oidcEnabled: config.oidc.enabled,
            oidcDisplayName: config.oidc.enabled ? config.oidc.displayName : '',
            oidcAutoRedirect: !config.localEnabled && config.oidc.enabled && config.oidc.autoRedirect,
            user: session ? session.user : null,
        });
    });

    router.post('/setup', loginLimiter, async (req, res) => {
        if (!config.enabled || !config.localEnabled) {
            res.status(403).json({ error: 'Local authentication is disabled' });
            return;
        }

        if (!verifyCsrf(req, config)) {
            logger.warn('auth', 'Blocked cross-origin setup request (CSRF check failed)', {
                origin: req.headers.origin,
                secFetchSite: req.headers['sec-fetch-site'],
                ip: req.ip,
            });
            res.status(403).json({ error: 'Forbidden' });
            return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const username = typeof body.username === 'string' ? body.username.trim() : '';
        const email = typeof body.email === 'string' ? body.email.trim() : '';
        const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
        const password = body.password;

        if (!USERNAME_REGEX.test(username)) {
            res.status(400).json({ error: 'Invalid username (3-64 chars: letters, numbers, ., _, @, -)' });
            return;
        }

        if (email && (email.length > 200 || !EMAIL_REGEX.test(email))) {
            res.status(400).json({ error: 'Invalid email address' });
            return;
        }

        if (displayName.length > 100) {
            res.status(400).json({ error: 'Invalid displayName (max 100 chars)' });
            return;
        }

        const passwordError = validatePasswordStrength(password);
        if (passwordError) {
            res.status(400).json({ error: passwordError });
            return;
        }

        if (countUsers(db) > 0) {
            res.status(409).json({ error: 'Initial setup already completed' });
            return;
        }

        const passwordHash = await hashPassword(password as string);
        const createdUser = createFirstLocalUserAtomic(db, {
            username,
            email: email || null,
            displayName: displayName || username,
            passwordHash,
        });

        if (!createdUser) {
            res.status(409).json({ error: 'Initial setup already completed' });
            return;
        }

        const session = createSession(db, config, { userId: createdUser.id, authMethod: 'local' });
        setSessionCookie(req, res, config, session.rawToken);

        logger.info('auth', 'Initial local admin account created via setup', {
            userId: createdUser.id,
            username: createdUser.username,
            ip: req.ip,
        });

        res.status(201).json({
            ok: true,
            user: toPublicAuthUser(createdUser, 'local'),
        });
    });

    router.post('/login', loginLimiter, async (req, res) => {
        if (!config.enabled || !config.localEnabled) {
            res.status(403).json({ error: 'Local authentication is disabled' });
            return;
        }

        if (!verifyCsrf(req, config)) {
            logger.warn('auth', 'Blocked cross-origin setup request (CSRF check failed)', {
                origin: req.headers.origin,
                secFetchSite: req.headers['sec-fetch-site'],
                ip: req.ip,
            });
            res.status(403).json({ error: 'Forbidden' });
            return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const rawIdentifier =
            typeof body.identifier === 'string'
                ? body.identifier
                : typeof body.username === 'string'
                  ? body.username
                  : '';
        const identifier = rawIdentifier.trim();
        const password = typeof body.password === 'string' ? body.password : '';

        if (!identifier || !password || identifier.length > 200 || password.length > 128) {
            res.status(400).json({ error: 'Username/email and password are required' });
            return;
        }

        const user = findLocalUserByIdentifier(db, identifier);
        const passwordValid = await verifyPasswordConstantTime(password, user?.password_hash ?? null);

        if (!user || !passwordValid) {
            logger.warn('auth', 'Failed local login attempt', {
                identifier,
                ip: req.ip,
            });
            res.status(401).json({ error: 'Invalid credentials' });
            return;
        }

        // Rotate any existing session presented by the client
        const existingSession = getSessionFromRequest(db, req, config);
        if (existingSession) {
            deleteSessionByTokenHash(db, existingSession.tokenHash);
        }

        const session = createSession(db, config, { userId: user.id, authMethod: 'local' });
        setSessionCookie(req, res, config, session.rawToken);

        logger.info('auth', 'Local login succeeded', {
            userId: user.id,
            username: user.username,
            ip: req.ip,
        });

        res.json({
            ok: true,
            user: toPublicAuthUser(user, 'local'),
        });
    });

    router.post('/logout', async (req, res) => {
        if (!config.enabled) {
            res.json({ ok: true });
            return;
        }

        const session = getSessionFromRequest(db, req, config);
        if (session && !verifyCsrf(req, config)) {
            logger.warn('auth', 'Blocked cross-origin logout request (CSRF check failed)', {
                origin: req.headers.origin,
                secFetchSite: req.headers['sec-fetch-site'],
                ip: req.ip,
            });
            res.status(403).json({ error: 'Forbidden' });
            return;
        }

        let logoutUrl: string | null = null;
        if (session) {
            deleteSessionByTokenHash(db, session.tokenHash);
            if (session.authMethod === 'oidc') {
                logoutUrl = await buildOidcLogoutUrl(config, isProduction, session.idToken ?? undefined);
            }
            logger.info('auth', 'User logged out', {
                userId: session.user.id,
                authMethod: session.authMethod,
                ip: req.ip,
            });
        }

        clearSessionCookie(req, res, config);
        res.json({
            ok: true,
            ...(logoutUrl ? { logoutUrl } : {}),
        });
    });

    router.post('/password', loginLimiter, async (req, res) => {
        if (!config.enabled || !config.localEnabled) {
            res.status(403).json({ error: 'Local authentication is disabled' });
            return;
        }

        const session = getSessionFromRequest(db, req, config);
        if (!session) {
            res.status(401).json({ error: 'Authentication required' });
            return;
        }

        if (!verifyCsrf(req, config)) {
            res.status(403).json({ error: 'Forbidden' });
            return;
        }

        if (session.authMethod !== 'local') {
            res.status(400).json({ error: 'Password changes are only supported for local accounts' });
            return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
        const newPassword = body.newPassword;

        if (!currentPassword || currentPassword.length > 128) {
            res.status(400).json({ error: 'Current password is required' });
            return;
        }

        const passwordError = validatePasswordStrength(newPassword);
        if (passwordError) {
            res.status(400).json({ error: passwordError });
            return;
        }

        const user = findUserById(db, session.user.id);
        if (!user || !user.password_hash) {
            res.status(400).json({ error: 'Local password is not set for this account' });
            return;
        }

        const currentValid = await verifyPassword(currentPassword, user.password_hash);
        if (!currentValid) {
            logger.warn('auth', 'Failed password change attempt (invalid current password)', {
                userId: user.id,
                ip: req.ip,
            });
            res.status(401).json({ error: 'Current password is incorrect' });
            return;
        }

        const newHash = await hashPassword(newPassword as string);
        updateUserPassword(db, user.id, newHash);
        deleteAllUserSessions(db, user.id);

        const nextSession = createSession(db, config, { userId: user.id, authMethod: 'local' });
        setSessionCookie(req, res, config, nextSession.rawToken);

        logger.info('auth', 'Local user password changed and sessions rotated', {
            userId: user.id,
            ip: req.ip,
        });

        res.json({ ok: true });
    });

    router.get('/oidc/login', oidcLimiter, async (req, res) => {
        if (!config.enabled || !config.oidc.enabled) {
            res.status(404).json({ error: 'OIDC authentication is not enabled' });
            return;
        }

        try {
            const authorizationUrl = await startOidcLogin(db, config, isProduction, req.query.returnTo);
            res.redirect(302, authorizationUrl);
        } catch (err) {
            logger.error('auth', 'Failed to start OIDC login flow', { ip: req.ip }, err);
            res.redirect(302, '/charging?authError=oidc_failed');
        }
    });

    router.get('/oidc/callback', oidcLimiter, async (req, res) => {
        if (!config.enabled || !config.oidc.enabled) {
            res.status(404).json({ error: 'OIDC authentication is not enabled' });
            return;
        }

        try {
            const callbackUrl = new URL(config.oidc.redirectUri);
            const rawQueryIndex = req.url.indexOf('?');
            callbackUrl.search = rawQueryIndex >= 0 ? req.url.slice(rawQueryIndex) : '';

            const result = await handleOidcCallback(db, config, isProduction, callbackUrl);

            const existingSession = getSessionFromRequest(db, req, config);
            if (existingSession) {
                deleteSessionByTokenHash(db, existingSession.tokenHash);
            }

            const session = createSession(db, config, {
                userId: result.user.id,
                authMethod: 'oidc',
                idToken: result.idToken ?? null,
            });
            setSessionCookie(req, res, config, session.rawToken);

            logger.info('auth', 'OIDC login succeeded', {
                userId: result.user.id,
                username: result.user.username ?? undefined,
                ip: req.ip,
            });

            res.redirect(302, result.returnTo);
        } catch (err) {
            const errorCode = err instanceof OidcFlowError ? err.code : 'oidc_failed';
            logger.warn('auth', 'OIDC callback failed', { errorCode, ip: req.ip }, err);
            res.redirect(302, `/charging?authError=${encodeURIComponent(errorCode)}`);
        }
    });

    return router;
}
