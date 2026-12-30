import { useState } from 'react';
import type { FormEvent } from 'react';
import { Eye, EyeOff, Languages, Loader2, Lock, LogIn, Moon, ShieldCheck, Sun, Zap } from 'lucide-react';
import type { AuthStatus } from '../types';
import { useI18n } from '../i18n/I18nContext';
import { useTheme } from '../hooks/useTheme';

interface AuthViewProps {
    status: AuthStatus;
    authError: string | null;
    submitting: boolean;
    redirectingToOidc: boolean;
    onLogin: (identifier: string, password: string) => Promise<void>;
    onSetup: (payload: { username: string; password: string; email?: string; displayName?: string }) => Promise<void>;
    onOidcLogin: () => void;
    onClearError: () => void;
}

const USERNAME_REGEX = /^[a-zA-Z0-9._@-]{3,64}$/;

export function AuthView({
    status,
    authError,
    submitting,
    redirectingToOidc,
    onLogin,
    onSetup,
    onOidcLogin,
    onClearError,
}: AuthViewProps) {
    const { t, locale, setLocale } = useI18n();
    const { theme, toggleTheme } = useTheme();

    const [identifier, setIdentifier] = useState('');
    const [username, setUsername] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [localError, setLocalError] = useState<string | null>(null);

    const resolveErrorMessage = (errorCode: string | null): string | null => {
        if (!errorCode) return null;
        switch (errorCode) {
            case 'invalid_credentials':
                return t.authErrorInvalidCredentials;
            case 'access_denied':
                return t.authErrorAccessDenied;
            case 'oidc_failed':
                return t.authErrorOidcFailed;
            case 'invalid_state':
                return t.authErrorInvalidState;
            case 'session_expired':
                return t.authErrorSessionExpired;
            case 'generic':
                return t.authErrorGeneric;
            default:
                return errorCode;
        }
    };

    const displayedError = localError || resolveErrorMessage(authError);
    const isSetupMode = status.localEnabled && status.needsSetup;
    const providerLabel = status.oidcDisplayName || 'SSO';

    const handleLoginSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setLocalError(null);
        onClearError();
        if (!identifier.trim() || !password) return;
        try {
            await onLogin(identifier.trim(), password);
        } catch {
            // Error state is handled by useAuth
        }
    };

    const handleSetupSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setLocalError(null);
        onClearError();

        const trimmedUsername = username.trim();
        if (!USERNAME_REGEX.test(trimmedUsername)) {
            setLocalError(t.invalidUsername);
            return;
        }
        if (password.length < 8) {
            setLocalError(t.passwordTooShort);
            return;
        }
        if (password !== confirmPassword) {
            setLocalError(t.passwordsDoNotMatch);
            return;
        }

        try {
            await onSetup({
                username: trimmedUsername,
                password,
                ...(email.trim() ? { email: email.trim() } : {}),
            });
        } catch {
            // Error state is handled by useAuth
        }
    };

    return (
        <div className="flex flex-col min-h-[100dvh] max-w-lg mx-auto w-full bg-[var(--color-bg)]">
            <header className="px-4 py-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <div className="w-8 h-8 shrink-0 rounded-lg bg-[var(--color-primary)] flex items-center justify-center">
                        <Zap size={18} className="text-white" />
                    </div>
                    <div className="flex flex-col">
                        <span className="text-lg font-bold leading-tight text-[var(--color-text)]">{t.appName}</span>
                        <span className="text-[11px] font-medium leading-tight text-[var(--color-text-muted)]">
                            {__APP_VERSION__}
                        </span>
                    </div>
                </div>
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={() => setLocale(locale === 'de' ? 'en' : 'de')}
                        className="p-2 rounded-xl text-[var(--color-text-muted)] hover:bg-[var(--color-highlight-muted)] active:scale-90 transition-all flex items-center gap-1"
                        aria-label="Switch language"
                    >
                        <Languages size={18} />
                        <span className="text-xs font-bold uppercase">{locale}</span>
                    </button>
                    <button
                        type="button"
                        onClick={toggleTheme}
                        className="p-2 rounded-xl text-[var(--color-text-muted)] hover:bg-[var(--color-highlight-muted)] active:scale-90 transition-all"
                        aria-label={theme === 'dark' ? t.lightMode : t.darkMode}
                    >
                        {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
                    </button>
                </div>
            </header>

            <main className="flex-1 flex items-center justify-center px-4 py-8">
                <div className="w-full max-w-sm rounded-2xl bg-[var(--color-card)] border border-[var(--color-border)] p-6 shadow-sm space-y-5">
                    <div className="flex flex-col items-center text-center gap-2">
                        <div className="w-12 h-12 rounded-2xl bg-[var(--color-highlight)] flex items-center justify-center text-[var(--color-primary)]">
                            {isSetupMode ? <ShieldCheck size={24} /> : <Lock size={24} />}
                        </div>
                        <h1 className="text-xl font-bold text-[var(--color-text)]">
                            {isSetupMode ? t.setupTitle : t.signIn}
                        </h1>
                        <p className="text-sm text-[var(--color-text-muted)]">
                            {isSetupMode ? t.setupSubtitle : t.signInSubtitle}
                        </p>
                    </div>

                    {displayedError && (
                        <div
                            role="alert"
                            className="rounded-xl bg-[var(--color-highlight-danger)] border border-[var(--color-danger)]/30 px-3.5 py-2.5 text-sm text-[var(--color-danger)]"
                        >
                            {displayedError}
                        </div>
                    )}

                    {redirectingToOidc ? (
                        <div className="flex flex-col items-center gap-4 py-4">
                            <Loader2 size={28} className="animate-spin text-[var(--color-primary)]" />
                            <p className="text-sm text-[var(--color-text-muted)] text-center">
                                {t.redirectingToProvider.replace('{provider}', providerLabel)}
                            </p>
                            <button
                                type="button"
                                onClick={onOidcLogin}
                                className="w-full py-2.5 px-4 rounded-xl bg-[var(--color-primary)] hover:bg-[var(--color-primary-dark)] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2"
                            >
                                <LogIn size={16} />
                                {t.signInWithProvider.replace('{provider}', providerLabel)}
                            </button>
                        </div>
                    ) : isSetupMode ? (
                        <form onSubmit={handleSetupSubmit} className="space-y-4">
                            <div className="space-y-1.5">
                                <label htmlFor="setup-username" className="block text-sm font-medium text-[var(--color-text)]">
                                    {t.username}
                                </label>
                                <input
                                    id="setup-username"
                                    type="text"
                                    autoComplete="username"
                                    required
                                    value={username}
                                    onChange={(e) => setUsername(e.target.value)}
                                    placeholder={t.usernamePlaceholder}
                                    className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-2.5 text-sm text-[var(--color-text)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
                                />
                            </div>

                            <div className="space-y-1.5">
                                <label htmlFor="setup-email" className="block text-sm font-medium text-[var(--color-text)]">
                                    {t.emailOptional}
                                </label>
                                <input
                                    id="setup-email"
                                    type="email"
                                    autoComplete="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    placeholder={t.emailPlaceholder}
                                    className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-2.5 text-sm text-[var(--color-text)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
                                />
                            </div>

                            <div className="space-y-1.5">
                                <label htmlFor="setup-password" className="block text-sm font-medium text-[var(--color-text)]">
                                    {t.password}
                                </label>
                                <div className="relative">
                                    <input
                                        id="setup-password"
                                        type={showPassword ? 'text' : 'password'}
                                        autoComplete="new-password"
                                        required
                                        minLength={8}
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        placeholder={t.passwordPlaceholder}
                                        className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-2.5 pr-10 text-sm text-[var(--color-text)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword((prev) => !prev)}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                                        aria-label={showPassword ? t.hidePassword : t.showPassword}
                                    >
                                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                    </button>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <label htmlFor="setup-confirm-password" className="block text-sm font-medium text-[var(--color-text)]">
                                    {t.confirmPassword}
                                </label>
                                <input
                                    id="setup-confirm-password"
                                    type={showPassword ? 'text' : 'password'}
                                    autoComplete="new-password"
                                    required
                                    minLength={8}
                                    value={confirmPassword}
                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                    placeholder={t.confirmPasswordPlaceholder}
                                    className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-2.5 text-sm text-[var(--color-text)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
                                />
                            </div>

                            <button
                                type="submit"
                                disabled={submitting}
                                className="w-full py-2.5 px-4 rounded-xl bg-[var(--color-primary)] hover:bg-[var(--color-primary-dark)] disabled:opacity-60 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2"
                            >
                                {submitting ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
                                {t.createAdminAccount}
                            </button>

                            {status.oidcEnabled && (
                                <>
                                    <div className="relative flex items-center py-1">
                                        <div className="flex-grow border-t border-[var(--color-border)]" />
                                        <span className="mx-3 shrink text-xs font-medium uppercase text-[var(--color-text-muted)]">
                                            {t.orDivider}
                                        </span>
                                        <div className="flex-grow border-t border-[var(--color-border)]" />
                                    </div>

                                    <button
                                        type="button"
                                        onClick={onOidcLogin}
                                        className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold transition-colors flex items-center justify-center gap-2 border border-[var(--color-border)] bg-[var(--color-bg)] hover:bg-[var(--color-highlight-muted)] text-[var(--color-text)]"
                                    >
                                        <LogIn size={16} />
                                        {t.signInWithProvider.replace('{provider}', providerLabel)}
                                    </button>
                                </>
                            )}
                        </form>
                    ) : (
                        <div className="space-y-4">
                            {status.localEnabled && (
                                <form onSubmit={handleLoginSubmit} className="space-y-4">
                                    <div className="space-y-1.5">
                                        <label htmlFor="login-identifier" className="block text-sm font-medium text-[var(--color-text)]">
                                            {t.usernameOrEmail}
                                        </label>
                                        <input
                                            id="login-identifier"
                                            type="text"
                                            autoComplete="username"
                                            required
                                            value={identifier}
                                            onChange={(e) => setIdentifier(e.target.value)}
                                            placeholder={t.usernameOrEmailPlaceholder}
                                            className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-2.5 text-sm text-[var(--color-text)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
                                        />
                                    </div>

                                    <div className="space-y-1.5">
                                        <label htmlFor="login-password" className="block text-sm font-medium text-[var(--color-text)]">
                                            {t.password}
                                        </label>
                                        <div className="relative">
                                            <input
                                                id="login-password"
                                                type={showPassword ? 'text' : 'password'}
                                                autoComplete="current-password"
                                                required
                                                value={password}
                                                onChange={(e) => setPassword(e.target.value)}
                                                placeholder={t.passwordPlaceholder}
                                                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-2.5 pr-10 text-sm text-[var(--color-text)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowPassword((prev) => !prev)}
                                                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                                                aria-label={showPassword ? t.hidePassword : t.showPassword}
                                            >
                                                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                            </button>
                                        </div>
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={submitting}
                                        className="w-full py-2.5 px-4 rounded-xl bg-[var(--color-primary)] hover:bg-[var(--color-primary-dark)] disabled:opacity-60 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2"
                                    >
                                        {submitting ? <Loader2 size={16} className="animate-spin" /> : <LogIn size={16} />}
                                        {t.signIn}
                                    </button>
                                </form>
                            )}

                            {status.localEnabled && status.oidcEnabled && (
                                <div className="relative flex items-center py-1">
                                    <div className="flex-grow border-t border-[var(--color-border)]" />
                                    <span className="mx-3 shrink text-xs font-medium uppercase text-[var(--color-text-muted)]">
                                        {t.orDivider}
                                    </span>
                                    <div className="flex-grow border-t border-[var(--color-border)]" />
                                </div>
                            )}

                            {status.oidcEnabled && (
                                <button
                                    type="button"
                                    onClick={onOidcLogin}
                                    className={`w-full py-2.5 px-4 rounded-xl text-sm font-semibold transition-colors flex items-center justify-center gap-2 ${
                                        status.localEnabled
                                            ? 'border border-[var(--color-border)] bg-[var(--color-bg)] hover:bg-[var(--color-highlight-muted)] text-[var(--color-text)]'
                                            : 'bg-[var(--color-primary)] hover:bg-[var(--color-primary-dark)] text-white'
                                    }`}
                                >
                                    <LogIn size={16} />
                                    {t.signInWithProvider.replace('{provider}', providerLabel)}
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </main>
        </div>
    );
}
