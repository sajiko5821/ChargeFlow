export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogComponent = 'server' | 'http' | 'db' | 'mqtt' | 'csv' | 'process' | 'auth';
export type LogContext = Record<string, unknown>;

export interface ErrorDetails {
    message: string;
    code?: string;
    stack?: string;
}

const LEVEL_WEIGHTS: Record<LogLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
};

const SENSITIVE_KEY_PATTERN = /password|secret|token|authorization|cookie|session|code/i;
const loggedErrors = new WeakSet<object>();

function parseLogLevel(rawLevel: string | undefined): LogLevel {
    const normalized = (rawLevel || '').trim().toLowerCase();
    if (normalized === 'debug' || normalized === 'info' || normalized === 'warn' || normalized === 'error') {
        return normalized;
    }
    return 'info';
}

const ACTIVE_LOG_LEVEL: LogLevel = parseLogLevel(process.env.LOG_LEVEL);

function shouldLog(level: LogLevel): boolean {
    return LEVEL_WEIGHTS[level] >= LEVEL_WEIGHTS[ACTIVE_LOG_LEVEL];
}

export function sanitizeUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
        return trimmed;
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.username || parsed.password) {
            parsed.username = parsed.username ? '***' : '';
            parsed.password = parsed.password ? '***' : '';
        }
        return parsed.toString().replace(/\/$/, trimmed.endsWith('/') ? '/' : '');
    } catch {
        return trimmed.replace(/:\/\/[^@/\s]+@/, '://***@');
    }
}

const SENSITIVE_QUERY_PARAM_PATTERN = /^(code|state|id_token|access_token|refresh_token|token|session_state|id_token_hint)$/i;

export function sanitizeRequestPath(originalUrl: string): string {
    const queryIndex = originalUrl.indexOf('?');
    if (queryIndex === -1) {
        return originalUrl;
    }

    const pathname = originalUrl.slice(0, queryIndex);
    if (pathname.startsWith('/api/auth/oidc/callback')) {
        return `${pathname}?[REDACTED]`;
    }

    const rawQuery = originalUrl.slice(queryIndex + 1);
    const params = new URLSearchParams(rawQuery);
    let redacted = false;
    for (const key of Array.from(params.keys())) {
        if (SENSITIVE_QUERY_PARAM_PATTERN.test(key)) {
            params.set(key, '[REDACTED]');
            redacted = true;
        }
    }

    return redacted ? `${pathname}?${params.toString()}` : originalUrl;
}

export function markErrorLogged(err: unknown): void {
    if (typeof err === 'object' && err !== null) {
        loggedErrors.add(err);
    }
}

export function isErrorLogged(err: unknown): boolean {
    return typeof err === 'object' && err !== null && loggedErrors.has(err);
}

function readStringProperty(obj: object, key: string): string | undefined {
    const value = (obj as Record<string, unknown>)[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function extractErrorDetails(err: unknown, depth = 0): ErrorDetails {
    if (err instanceof AggregateError) {
        const code = readStringProperty(err, 'code');
        const subDetails = err.errors.map((subErr) => extractErrorDetails(subErr, depth + 1));
        const subMessages = subDetails.map((d) => (d.code ? `${d.message} (${d.code})` : d.message)).filter(Boolean);
        const message = err.message.trim() || subMessages.join('; ') || err.name || 'AggregateError';

        const stackParts: string[] = [];
        if (err.stack) {
            stackParts.push(err.stack);
        }
        for (const [index, detail] of subDetails.entries()) {
            const label = `  [cause ${index}]: ${detail.code ? `${detail.message} (${detail.code})` : detail.message}`;
            stackParts.push(label);
            if (detail.stack) {
                const subStackLines = detail.stack.split('\n').slice(1);
                if (subStackLines.length > 0) {
                    stackParts.push(subStackLines.map((line) => `  ${line}`).join('\n'));
                }
            }
        }

        return {
            message,
            code,
            stack: stackParts.length > 0 ? stackParts.join('\n') : undefined,
        };
    }

    if (err instanceof Error) {
        const code = readStringProperty(err, 'code');
        const message = err.message.trim() || code || err.name || 'Error';
        const stackParts: string[] = [];
        if (err.stack) {
            stackParts.push(err.stack);
        }

        const cause = (err as Error & { cause?: unknown }).cause;
        if (cause !== undefined && depth < 3) {
            const causeDetails = extractErrorDetails(cause, depth + 1);
            stackParts.push(`Caused by: ${causeDetails.stack || causeDetails.message}`);
        }

        return {
            message,
            code,
            stack: stackParts.length > 0 ? stackParts.join('\n') : undefined,
        };
    }

    if (typeof err === 'object' && err !== null) {
        const code = readStringProperty(err, 'code');
        const message = readStringProperty(err, 'message');
        const stack = readStringProperty(err, 'stack');
        if (message || code || stack) {
            return {
                message: message || code || 'Unknown error object',
                code,
                stack,
            };
        }
        try {
            return { message: JSON.stringify(err) };
        } catch {
            return { message: '[Unserializable error object]' };
        }
    }

    return {
        message: err === undefined || err === null ? 'Unknown error' : String(err),
    };
}

function formatContextValue(value: unknown): string {
    if (typeof value === 'string') {
        if (value.length === 0) {
            return '""';
        }
        if (/[\s="]/.test(value)) {
            return JSON.stringify(value);
        }
        return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
        return String(value);
    }
    if (value === null) {
        return 'null';
    }
    try {
        return JSON.stringify(value);
    } catch {
        return '[Unserializable]';
    }
}

function formatContext(context: LogContext): string {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(context)) {
        if (value === undefined) {
            continue;
        }
        if (SENSITIVE_KEY_PATTERN.test(key)) {
            parts.push(`${key}=[REDACTED]`);
            continue;
        }
        parts.push(`${key}=${formatContextValue(value)}`);
    }
    return parts.length > 0 ? ` | ${parts.join(' ')}` : '';
}

function formatStack(stack: string): string {
    return stack
        .split('\n')
        .map((line) => `  ${line}`)
        .join('\n');
}

function writeLog(
    level: LogLevel,
    component: LogComponent,
    message: string,
    context?: LogContext,
    error?: unknown
): void {
    if (!shouldLog(level)) {
        return;
    }

    const mergedContext: LogContext = context ? { ...context } : {};
    let stack: string | undefined;

    if (error !== undefined) {
        const details = extractErrorDetails(error);
        if (mergedContext.reason === undefined) {
            mergedContext.reason = details.message;
        }
        if (details.code !== undefined && mergedContext.code === undefined) {
            mergedContext.code = details.code;
        }
        stack = details.stack;
    }

    const timestamp = new Date().toISOString();
    const header = `${timestamp} [${level.toUpperCase()}] [${component}] ${message}${formatContext(mergedContext)}`;
    const output = stack ? `${header}\n${formatStack(stack)}` : header;

    if (level === 'error') {
        console.error(output);
    } else if (level === 'warn') {
        console.warn(output);
    } else {
        console.log(output);
    }
}

export const logger = {
    debug(component: LogComponent, message: string, context?: LogContext): void {
        writeLog('debug', component, message, context);
    },

    info(component: LogComponent, message: string, context?: LogContext): void {
        writeLog('info', component, message, context);
    },

    warn(component: LogComponent, message: string, context?: LogContext, error?: unknown): void {
        writeLog('warn', component, message, context, error);
    },

    error(component: LogComponent, message: string, context?: LogContext, error?: unknown): void {
        writeLog('error', component, message, context, error);
    },

    connectionFailed(component: LogComponent, target: string, error: unknown, context?: LogContext): void {
        writeLog(
            'error',
            component,
            'Connection failed',
            {
                target: sanitizeUrl(target),
                ...context,
            },
            error
        );
        markErrorLogged(error);
    },
};

export function printStartupBanner(version: string): void {
    const timestamp = new Date().toISOString();
    const prefix = `${timestamp} [INFO] [server] `;
    const banner = [
        " .-----------------.",
        "/         /|        \\    ____ _                            _____ _",
        "|        /#|        |   / ___| |__   __ _ _ __ __ _  ___  |  ___| | ___  __      __",
        "|       /##|____    |  | |   | '_ \\ / _` | '__/ _` |/ _ \\ | |_  | |/ _ \\ \\ \\ /\\ / /",
        "|      /#######/    |  | |___| | | | (_| | | | (_| |  __/ |  _| | | (_) | \\ V  V /",
        "|     /#######/     |   \\____|_| |_|\\__,_|_|  \\__, |\\___| |_|   |_|\\___/   \\_/\\_/",
        "|     '---|##/      |                         |___/",
        "\\         |#/       /   Version: " + version,
        " '-----------------'",
    ]
        .map((line) => `${prefix}${line}`)
        .join('\n');

    console.log(banner);
}
