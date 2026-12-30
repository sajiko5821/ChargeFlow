export type FrontendLogLevel = 'info' | 'warn' | 'error';
export type FrontendLogComponent = 'app' | 'api' | 'ui';
export type FrontendLogContext = Record<string, unknown>;

const SENSITIVE_KEY_PATTERN = /password|secret|token|authorization/i;

function extractErrorDetails(err: unknown): { message: string; stack?: string } {
    if (err instanceof Error) {
        return {
            message: err.message.trim() || err.name || 'Error',
            stack: err.stack,
        };
    }
    if (typeof err === 'object' && err !== null) {
        const message = (err as Record<string, unknown>).message;
        const stack = (err as Record<string, unknown>).stack;
        if (typeof message === 'string' || typeof stack === 'string') {
            return {
                message: typeof message === 'string' && message.trim() ? message : 'Unknown error object',
                stack: typeof stack === 'string' ? stack : undefined,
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
    if (typeof value === 'number' || typeof value === 'boolean') {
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

function formatContext(context: FrontendLogContext): string {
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

function writeLog(
    level: FrontendLogLevel,
    component: FrontendLogComponent,
    message: string,
    context?: FrontendLogContext,
    error?: unknown
): void {
    const mergedContext: FrontendLogContext = context ? { ...context } : {};
    let stack: string | undefined;

    if (error !== undefined) {
        const details = extractErrorDetails(error);
        if (mergedContext.reason === undefined) {
            mergedContext.reason = details.message;
        }
        stack = details.stack;
    }

    const header = `${new Date().toISOString()} [${level.toUpperCase()}] [${component}] ${message}${formatContext(mergedContext)}`;
    const output = stack
        ? `${header}\n${stack.split('\n').map((line) => `  ${line}`).join('\n')}`
        : header;

    if (level === 'error') {
        console.error(output);
    } else if (level === 'warn') {
        console.warn(output);
    } else {
        console.info(output);
    }
}

export const logger = {
    info(component: FrontendLogComponent, message: string, context?: FrontendLogContext): void {
        writeLog('info', component, message, context);
    },

    warn(component: FrontendLogComponent, message: string, context?: FrontendLogContext, error?: unknown): void {
        writeLog('warn', component, message, context, error);
    },

    error(component: FrontendLogComponent, message: string, context?: FrontendLogContext, error?: unknown): void {
        writeLog('error', component, message, context, error);
    },

    connectionFailed(component: FrontendLogComponent, target: string, error: unknown, context?: FrontendLogContext): void {
        writeLog(
            'error',
            component,
            'Connection failed',
            { target, ...context },
            error
        );
    },
};
