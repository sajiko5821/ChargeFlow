import { useCallback, useEffect, useRef, useState } from 'react';
import {
    getAuthStatus,
    loginLocal,
    logoutAuth,
    setUnauthorizedHandler,
    setupLocalAdmin,
} from '../db/database';
import type { AuthStatus } from '../types';
import { logger } from '../utils/logger';

const DEFAULT_AUTH_STATUS: AuthStatus = {
    authEnabled: false,
    authenticated: true,
    needsSetup: false,
    localEnabled: false,
    oidcEnabled: false,
    oidcDisplayName: '',
    oidcAutoRedirect: false,
    user: null,
};

export interface UseAuth {
    loading: boolean;
    status: AuthStatus;
    authError: string | null;
    submitting: boolean;
    redirectingToOidc: boolean;
    login: (identifier: string, password: string) => Promise<void>;
    setup: (payload: { username: string; password: string; email?: string; displayName?: string }) => Promise<void>;
    logout: () => Promise<void>;
    startOidcLogin: () => void;
    clearAuthError: () => void;
}

export function useAuth(): UseAuth {
    const [loading, setLoading] = useState(true);
    const [status, setStatus] = useState<AuthStatus>(DEFAULT_AUTH_STATUS);
    const [authError, setAuthError] = useState<string | null>(() => {
        const params = new URLSearchParams(window.location.search);
        return params.get('authError');
    });
    const [submitting, setSubmitting] = useState(false);
    const [redirectingToOidc, setRedirectingToOidc] = useState(false);
    const autoRedirectAttemptedRef = useRef(false);

    const startOidcLogin = useCallback(() => {
        setRedirectingToOidc(true);
        const rawPath = `${window.location.pathname}${window.location.search}`;
        const returnTo = rawPath.startsWith('/') && !rawPath.startsWith('/api/auth') ? rawPath : '/charging';
        const cleanParams = new URLSearchParams(window.location.search);
        cleanParams.delete('authError');
        cleanParams.delete('noAutoRedirect');
        const cleanQuery = cleanParams.toString();
        const safeReturnTo = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}` || '/charging';
        const target = returnTo === '/' ? '/charging' : safeReturnTo;
        window.location.assign(`/api/auth/oidc/login?returnTo=${encodeURIComponent(target)}`);
    }, []);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const urlAuthError = params.get('authError');
        const noAutoRedirect = params.has('noAutoRedirect');

        if (urlAuthError) {
            params.delete('authError');
            const nextQuery = params.toString();
            const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
            window.history.replaceState(null, '', nextUrl);
        }

        let cancelled = false;
        getAuthStatus()
            .then((nextStatus) => {
                if (cancelled) return;
                setStatus(nextStatus);
                setLoading(false);

                const shouldAutoRedirect =
                    nextStatus.authEnabled &&
                    !nextStatus.authenticated &&
                    !nextStatus.localEnabled &&
                    nextStatus.oidcEnabled &&
                    nextStatus.oidcAutoRedirect &&
                    !urlAuthError &&
                    !noAutoRedirect &&
                    !autoRedirectAttemptedRef.current;

                if (shouldAutoRedirect) {
                    autoRedirectAttemptedRef.current = true;
                    startOidcLogin();
                }
            })
            .catch((err) => {
                if (cancelled) return;
                logger.error('ui', 'Failed to load authentication status', { action: 'load_auth_status' }, err);
                setAuthError('oidc_failed');
                setStatus({
                    ...DEFAULT_AUTH_STATUS,
                    authEnabled: true,
                    authenticated: false,
                });
                setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [startOidcLogin]);

    useEffect(() => {
        setUnauthorizedHandler(() => {
            setStatus((prev) => {
                if (!prev.authEnabled || !prev.authenticated) {
                    return prev;
                }
                return {
                    ...prev,
                    authenticated: false,
                    user: null,
                };
            });
            setAuthError('session_expired');
        });

        return () => {
            setUnauthorizedHandler(null);
        };
    }, []);

    const login = useCallback(async (identifier: string, password: string) => {
        setSubmitting(true);
        setAuthError(null);
        try {
            const result = await loginLocal(identifier, password);
            setStatus((prev) => ({
                ...prev,
                authenticated: true,
                needsSetup: false,
                user: result.user,
            }));
        } catch (err) {
            const message = err instanceof Error ? err.message : '';
            if (message.includes('Invalid credentials') || message.includes('401')) {
                setAuthError('invalid_credentials');
            } else {
                setAuthError(message || 'generic');
            }
            throw err;
        } finally {
            setSubmitting(false);
        }
    }, []);

    const setup = useCallback(
        async (payload: { username: string; password: string; email?: string; displayName?: string }) => {
            setSubmitting(true);
            setAuthError(null);
            try {
                const result = await setupLocalAdmin(payload);
                setStatus((prev) => ({
                    ...prev,
                    authenticated: true,
                    needsSetup: false,
                    user: result.user,
                }));
            } catch (err) {
                const message = err instanceof Error ? err.message : '';
                setAuthError(message || 'generic');
                throw err;
            } finally {
                setSubmitting(false);
            }
        },
        []
    );

    const logout = useCallback(async () => {
        setSubmitting(true);
        try {
            const result = await logoutAuth();
            if (result.logoutUrl) {
                window.location.assign(result.logoutUrl);
                return;
            }
        } catch (err) {
            logger.error('ui', 'Logout request failed', { action: 'logout' }, err);
        } finally {
            setSubmitting(false);
        }

        setAuthError(null);
        setRedirectingToOidc(false);
        setStatus((prev) => ({
            ...prev,
            authenticated: false,
            user: null,
        }));

        if (status.oidcAutoRedirect && !status.localEnabled) {
            const url = new URL(window.location.href);
            url.searchParams.set('noAutoRedirect', '1');
            window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
        }
    }, [status.localEnabled, status.oidcAutoRedirect]);

    const clearAuthError = useCallback(() => {
        setAuthError(null);
    }, []);

    return {
        loading,
        status,
        authError,
        submitting,
        redirectingToOidc,
        login,
        setup,
        logout,
        startOidcLogin,
        clearAuthError,
    };
}
