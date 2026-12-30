export type CookieSecureMode = 'auto' | 'true' | 'false';

export interface OidcConfig {
    enabled: boolean;
    issuerUrl: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    scopes: string;
    displayName: string;
    autoRedirect: boolean;
    allowedGroups: string[];
    groupsClaim: string;
    allowedEmails: string[];
    requireVerifiedEmail: boolean;
    allowInsecureHttp: boolean;
}

export interface AuthConfig {
    enabled: boolean;
    localEnabled: boolean;
    adminUsername: string;
    adminPassword: string;
    adminEmail: string;
    sessionTtlHours: number;
    cookieName: string;
    cookieSecure: CookieSecureMode;
    apiKey: string;
    appUrl: string;
    rateLimitMax: number;
    oidc: OidcConfig;
}

function parseList(raw: string | undefined, lowercase = false): string[] {
    if (!raw) return [];
    return raw
        .split(',')
        .map((entry) => (lowercase ? entry.trim().toLowerCase() : entry.trim()))
        .filter((entry) => entry.length > 0);
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
    if (!raw || raw.trim().length === 0) return fallback;
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed) || Number.isNaN(parsed)) return fallback;
    return Math.min(Math.max(parsed, min), max);
}

function parseCookieSecureMode(raw: string | undefined): CookieSecureMode {
    const normalized = (raw || '').trim().toLowerCase();
    if (normalized === 'true') return 'true';
    if (normalized === 'false') return 'false';
    return 'auto';
}

function normalizeBaseUrl(raw: string | undefined): string {
    return (raw || '').trim().replace(/\/+$/, '');
}

function parseHttpUrl(raw: string): URL | null {
    try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

export function loadAuthConfig(): AuthConfig {
    const appUrl = normalizeBaseUrl(process.env.APP_URL);
    const explicitRedirectUri = (process.env.OIDC_REDIRECT_URI || '').trim();
    const redirectUri = explicitRedirectUri || (appUrl ? `${appUrl}/api/auth/oidc/callback` : '');

    return {
        enabled: process.env.AUTH_ENABLED === 'true',
        localEnabled: process.env.AUTH_LOCAL_ENABLED !== 'false',
        adminUsername: (process.env.AUTH_ADMIN_USERNAME || '').trim(),
        adminPassword: process.env.AUTH_ADMIN_PASSWORD || '',
        adminEmail: (process.env.AUTH_ADMIN_EMAIL || '').trim(),
        sessionTtlHours: parsePositiveInt(process.env.AUTH_SESSION_TTL_HOURS, 168, 1, 8760),
        cookieName: (process.env.AUTH_COOKIE_NAME || 'chargeflow_session').trim() || 'chargeflow_session',
        cookieSecure: parseCookieSecureMode(process.env.AUTH_COOKIE_SECURE),
        apiKey: process.env.AUTH_API_KEY || '',
        appUrl,
        rateLimitMax: parsePositiveInt(process.env.AUTH_RATE_LIMIT_MAX, 15, 1, 1000),
        oidc: {
            enabled: process.env.OIDC_ENABLED === 'true',
            issuerUrl: normalizeBaseUrl(process.env.OIDC_ISSUER_URL),
            clientId: (process.env.OIDC_CLIENT_ID || '').trim(),
            clientSecret: process.env.OIDC_CLIENT_SECRET || '',
            redirectUri,
            scopes: (process.env.OIDC_SCOPES || 'openid profile email').trim() || 'openid profile email',
            displayName: (process.env.OIDC_DISPLAY_NAME || 'SSO').trim() || 'SSO',
            autoRedirect: process.env.OIDC_AUTO_REDIRECT === 'true',
            allowedGroups: parseList(process.env.OIDC_ALLOWED_GROUPS),
            groupsClaim: (process.env.OIDC_GROUPS_CLAIM || 'groups').trim() || 'groups',
            allowedEmails: parseList(process.env.OIDC_ALLOWED_EMAILS, true),
            requireVerifiedEmail: process.env.OIDC_REQUIRE_VERIFIED_EMAIL !== 'false',
            allowInsecureHttp: process.env.OIDC_ALLOW_INSECURE_HTTP === 'true',
        },
    };
}

export function validateAuthConfig(config: AuthConfig, isProduction: boolean): void {
    if (!config.enabled) {
        return;
    }

    if (!config.localEnabled && !config.oidc.enabled) {
        throw new Error(
            'AUTH_ENABLED=true requires at least one authentication method (set AUTH_LOCAL_ENABLED=true or OIDC_ENABLED=true).'
        );
    }

    const hasAdminUsername = config.adminUsername.length > 0;
    const hasAdminPassword = config.adminPassword.length > 0;
    if (hasAdminUsername !== hasAdminPassword) {
        throw new Error('AUTH_ADMIN_USERNAME and AUTH_ADMIN_PASSWORD must both be set when bootstrapping an admin user.');
    }

    if (hasAdminPassword && (config.adminPassword.length < 8 || config.adminPassword.length > 128)) {
        throw new Error('AUTH_ADMIN_PASSWORD must be between 8 and 128 characters long.');
    }

    if (config.appUrl && !parseHttpUrl(config.appUrl)) {
        throw new Error('APP_URL must be a valid http:// or https:// URL.');
    }

    if (config.oidc.enabled) {
        if (!config.oidc.issuerUrl) {
            throw new Error('OIDC_ISSUER_URL is required when OIDC_ENABLED=true.');
        }

        const issuer = parseHttpUrl(config.oidc.issuerUrl);
        if (!issuer) {
            throw new Error('OIDC_ISSUER_URL must be a valid http:// or https:// URL.');
        }
        if (issuer.protocol === 'http:' && isProduction && !config.oidc.allowInsecureHttp) {
            throw new Error(
                'OIDC_ISSUER_URL must use https:// in production (set OIDC_ALLOW_INSECURE_HTTP=true only for trusted local networks).'
            );
        }

        if (!config.oidc.clientId) {
            throw new Error('OIDC_CLIENT_ID is required when OIDC_ENABLED=true.');
        }

        if (!config.oidc.redirectUri) {
            throw new Error('OIDC_REDIRECT_URI or APP_URL is required when OIDC_ENABLED=true.');
        }

        if (!parseHttpUrl(config.oidc.redirectUri)) {
            throw new Error('OIDC_REDIRECT_URI must be a valid http:// or https:// URL.');
        }
    }
}
