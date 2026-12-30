import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function runGit(command: string): string | null {
    try {
        const output = execSync(command, {
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        return output || null;
    } catch {
        return null;
    }
}

export function resolveAppVersion(): string {
    const envVersion = (process.env.APP_VERSION || process.env.VITE_APP_VERSION || '').trim();
    if (envVersion) {
        return envVersion;
    }

    const exactTag = runGit('git describe --tags --exact-match');
    if (exactTag) {
        return exactTag;
    }

    const branch = runGit('git rev-parse --abbrev-ref HEAD');
    if (branch === 'dev') {
        return 'dev';
    }

    const latestTag = runGit('git describe --tags --abbrev=0');
    if (latestTag) {
        return latestTag;
    }

    try {
        const pkgPath = path.join(__dirname, '..', 'package.json');
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as { version?: string };
        if (pkg.version && pkg.version !== '0.0.0') {
            return pkg.version.startsWith('v') ? pkg.version : `v${pkg.version}`;
        }
    } catch {
        // Ignore read/parse errors and fall back to 'dev'
    }

    return 'dev';
}
