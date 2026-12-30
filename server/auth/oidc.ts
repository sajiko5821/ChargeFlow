import type Database from 'better-sqlite3';
import * as client from 'openid-client';
import type { AuthConfig } from './config.js';
import type { AuthUserRecord } from './db.js';
import { consumeOidcState, saveOidcState, upsertOidcUser } from './db.js';
import { logger } from '../logger.js';

export type OidcErrorCode = 'access_denied' | 'invalid_state' | 'oidc_failed';

export class OidcFlowError extends Error {
    public readonly code: OidcErrorCode;

    constructor(code: OidcErrorCode, message: string, cause?: unknown) {
        super(message, cause !== undefined ? { cause } : undefined);
        this.name = 'OidcFlowError';
        this.code = code;
    }
}

let cachedClientConfigPromise: Promise<client.Configuration> | null = null;
let cachedConfigKey = '';

function getOidcCacheKey(config: AuthConfig, isProduction: boolean): string {
    return [
        config.oidc.issuerUrl,
        config.oidc.clientId,
        config.oidc.clientSecret ? 'secret' : 'public',
        config.oidc.allowInsecureHttp ? 'http' : 'strict',
        isProduction ? 'prod' : 'dev',
    ].join('|');
}

export async function getOidcClientConfig(config: AuthConfig, isProduction: boolean): Promise<client.Configuration> {
    const cacheKey = getOidcCacheKey(config, isProduction);
    if (cachedClientConfigPromise && cachedConfigKey === cacheKey) {
        return cachedClientConfigPromise;
    }

    const issuerUrl = new URL(config.oidc.issuerUrl);
    const shouldAllowInsecure = issuerUrl.protocol === 'http:' && (!isProduction || config.oidc.allowInsecureHttp);

    const metadata = config.oidc.clientSecret ? { client_secret: config.oidc.clientSecret } : undefined;
    const clientAuth = config.oidc.clientSecret ? undefined : client.None();
    const options: client.DiscoveryRequestOptions = {
        timeout: 15,
        ...(shouldAllowInsecure ? { execute: [client.allowInsecureRequests] } : {}),
    };

    cachedConfigKey = cacheKey;
    cachedClientConfigPromise = client
        .discovery(issuerUrl, config.oidc.clientId, metadata, clientAuth, options)
        .catch((err) => {
            if (cachedConfigKey === cacheKey) {
                cachedClientConfigPromise = null;
                cachedConfigKey = '';
            }
            throw err;
        });

    return cachedClientConfigPromise;
}

export function sanitizeReturnTo(raw: unknown): string {
    if (typeof raw !== 'string') return '/charging';
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 200) return '/charging';
    if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '/charging';
    if (trimmed.startsWith('/api/auth')) return '/charging';
    return trimmed;
}

export async function startOidcLogin(
    db: Database.Database,
    config: AuthConfig,
    isProduction: boolean,
    rawReturnTo: unknown
): Promise<string> {
    const oidcConfig = await getOidcClientConfig(config, isProduction);
    const codeVerifier = client.randomPKCECodeVerifier();
    const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
    const state = client.randomState();
    const nonce = client.randomNonce();
    const returnTo = sanitizeReturnTo(rawReturnTo);

    saveOidcState(db, {
        state,
        nonce,
        codeVerifier,
        returnTo,
    });

    const authUrl = client.buildAuthorizationUrl(oidcConfig, {
        redirect_uri: config.oidc.redirectUri,
        scope: config.oidc.scopes,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state,
        nonce,
    });

    return authUrl.toString();
}

function extractClaimPath(claims: Record<string, unknown>, claimPath: string): unknown {
    const segments = claimPath.split('.').map((s) => s.trim()).filter(Boolean);
    let current: unknown = claims;
    for (const segment of segments) {
        if (segment === '__proto__' || segment === 'constructor' || segment === 'prototype') {
            return undefined;
        }
        if (typeof current !== 'object' || current === null || !Object.prototype.hasOwnProperty.call(current, segment)) {
            return undefined;
        }
        current = (current as Record<string, unknown>)[segment];
    }
    return current;
}

function normalizeStringArray(value: unknown): string[] {
    if (typeof value === 'string') {
        return value.trim() ? [value.trim()] : [];
    }
    if (Array.isArray(value)) {
        return value
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
    }
    return [];
}

function readStringClaim(claims: Record<string, unknown>, key: string): string | undefined {
    const value = claims[key];
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

export interface OidcCallbackResult {
    user: AuthUserRecord;
    idToken: string | undefined;
    returnTo: string;
}

export async function handleOidcCallback(
    db: Database.Database,
    config: AuthConfig,
    isProduction: boolean,
    callbackUrl: URL
): Promise<OidcCallbackResult> {
    const idpError = callbackUrl.searchParams.get('error');
    if (idpError) {
        const errorDesc = callbackUrl.searchParams.get('error_description') || idpError;
        if (idpError === 'access_denied') {
            throw new OidcFlowError('access_denied', `OIDC provider denied access: ${errorDesc}`);
        }
        throw new OidcFlowError('oidc_failed', `OIDC provider returned error: ${errorDesc}`);
    }

    const state = callbackUrl.searchParams.get('state');
    if (!state) {
        throw new OidcFlowError('invalid_state', 'Missing OIDC state parameter');
    }

    const stateRecord = consumeOidcState(db, state);
    if (!stateRecord) {
        throw new OidcFlowError('invalid_state', 'Invalid or expired OIDC state parameter');
    }

    const oidcConfig = await getOidcClientConfig(config, isProduction);
    let tokens: Awaited<ReturnType<typeof client.authorizationCodeGrant>>;
    try {
        tokens = await client.authorizationCodeGrant(oidcConfig, callbackUrl, {
            pkceCodeVerifier: stateRecord.code_verifier,
            expectedState: state,
            expectedNonce: stateRecord.nonce,
        });
    } catch (err) {
        throw new OidcFlowError('oidc_failed', 'OIDC authorization code exchange failed', err);
    }

    const idTokenClaims = tokens.claims();
    if (!idTokenClaims || typeof idTokenClaims.sub !== 'string' || !idTokenClaims.sub) {
        throw new OidcFlowError('oidc_failed', 'OIDC ID token is missing required sub claim');
    }

    const mergedClaims: Record<string, unknown> = { ...idTokenClaims };
    const serverMetadata = oidcConfig.serverMetadata();
    if (serverMetadata.userinfo_endpoint && tokens.access_token) {
        try {
            const userInfo = await client.fetchUserInfo(oidcConfig, tokens.access_token, idTokenClaims.sub);
            for (const [key, value] of Object.entries(userInfo)) {
                if (key === 'sub') continue;
                if (mergedClaims[key] === undefined && value !== undefined) {
                    mergedClaims[key] = value;
                }
            }
        } catch (err) {
            logger.warn('auth', 'Failed to fetch OIDC UserInfo endpoint; continuing with ID token claims', {}, err);
        }
    }

    const email = readStringClaim(mergedClaims, 'email');
    const normalizedEmail = email?.toLowerCase();
    const emailVerified = mergedClaims.email_verified === true;
    const preferredUsername = readStringClaim(mergedClaims, 'preferred_username');
    const displayName =
        readStringClaim(mergedClaims, 'name') ||
        preferredUsername ||
        email ||
        idTokenClaims.sub;

    // Access restriction: allowed emails
    if (config.oidc.allowedEmails.length > 0) {
        if (!normalizedEmail) {
            logger.warn('auth', 'OIDC login denied: missing email claim', { subject: idTokenClaims.sub });
            throw new OidcFlowError('access_denied', 'OIDC account does not provide an email address');
        }
        if (config.oidc.requireVerifiedEmail && !emailVerified) {
            logger.warn('auth', 'OIDC login denied: email is not verified', {
                subject: idTokenClaims.sub,
                email: normalizedEmail,
            });
            throw new OidcFlowError('access_denied', 'OIDC email address is not verified');
        }
        if (!config.oidc.allowedEmails.includes(normalizedEmail)) {
            logger.warn('auth', 'OIDC login denied: email not in allowlist', {
                subject: idTokenClaims.sub,
                email: normalizedEmail,
            });
            throw new OidcFlowError('access_denied', 'OIDC email address is not allowed');
        }
    }

    // Access restriction: allowed groups
    if (config.oidc.allowedGroups.length > 0) {
        const rawGroups = extractClaimPath(mergedClaims, config.oidc.groupsClaim);
        const userGroups = normalizeStringArray(rawGroups);
        const hasAllowedGroup = userGroups.some((group) => config.oidc.allowedGroups.includes(group));
        if (!hasAllowedGroup) {
            logger.warn('auth', 'OIDC login denied: user not in allowed groups', {
                subject: idTokenClaims.sub,
                groupsClaim: config.oidc.groupsClaim,
            });
            throw new OidcFlowError('access_denied', 'OIDC user is not a member of any allowed group');
        }
    }

    const issuer = serverMetadata.issuer || config.oidc.issuerUrl;
    const user = upsertOidcUser(db, {
        issuer,
        subject: idTokenClaims.sub,
        email: email ?? null,
        displayName,
        username: preferredUsername ?? null,
    });

    return {
        user,
        idToken: tokens.id_token,
        returnTo: sanitizeReturnTo(stateRecord.return_to),
    };
}

export async function buildOidcLogoutUrl(
    config: AuthConfig,
    isProduction: boolean,
    idToken?: string
): Promise<string | null> {
    if (!config.oidc.enabled) {
        return null;
    }

    try {
        const oidcConfig = await getOidcClientConfig(config, isProduction);
        if (!oidcConfig.serverMetadata().end_session_endpoint) {
            return null;
        }

        const params: Record<string, string> = {};
        if (idToken) {
            params.id_token_hint = idToken;
        }
        if (config.appUrl) {
            params.post_logout_redirect_uri = `${config.appUrl}/`;
        }

        return client.buildEndSessionUrl(oidcConfig, params).toString();
    } catch (err) {
        logger.warn('auth', 'Could not build OIDC end-session logout URL', {}, err);
        return null;
    }
}
