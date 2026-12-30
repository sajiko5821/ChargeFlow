import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;

export const MIN_PASSWORD_LEN = 8;
export const MAX_PASSWORD_LEN = 128;

function deriveKey(password: string, salt: Buffer, n: number, r: number, p: number, keyLen: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scrypt(password, salt, keyLen, { N: n, r, p }, (err, derivedKey) => {
            if (err) {
                reject(err);
                return;
            }
            resolve(derivedKey);
        });
    });
}

export function validatePasswordStrength(password: unknown): string | null {
    if (typeof password !== 'string') {
        return 'Password is required.';
    }
    if (password.length < MIN_PASSWORD_LEN) {
        return `Password must be at least ${MIN_PASSWORD_LEN} characters long.`;
    }
    if (password.length > MAX_PASSWORD_LEN) {
        return `Password must be at most ${MAX_PASSWORD_LEN} characters long.`;
    }
    return null;
}

export async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(SALT_LEN);
    const derived = await deriveKey(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P, KEY_LEN);
    return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') {
        return false;
    }

    const n = Number.parseInt(parts[1], 10);
    const r = Number.parseInt(parts[2], 10);
    const p = Number.parseInt(parts[3], 10);
    const saltHex = parts[4];
    const keyHex = parts[5];

    if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p) || n <= 1 || r <= 0 || p <= 0) {
        return false;
    }
    if (!saltHex || !keyHex || saltHex.length % 2 !== 0 || keyHex.length % 2 !== 0) {
        return false;
    }

    const salt = Buffer.from(saltHex, 'hex');
    const expectedKey = Buffer.from(keyHex, 'hex');
    if (salt.length === 0 || expectedKey.length === 0) {
        return false;
    }

    try {
        const derivedKey = await deriveKey(password, salt, n, r, p, expectedKey.length);
        if (derivedKey.length !== expectedKey.length) {
            return false;
        }
        return timingSafeEqual(derivedKey, expectedKey);
    } catch {
        return false;
    }
}

let dummyHashPromise: Promise<string> | null = null;

function getDummyHash(): Promise<string> {
    if (!dummyHashPromise) {
        dummyHashPromise = hashPassword(randomBytes(32).toString('hex'));
    }
    return dummyHashPromise;
}

export async function verifyPasswordConstantTime(password: string, storedHash: string | null): Promise<boolean> {
    if (!storedHash) {
        const dummyHash = await getDummyHash();
        await verifyPassword(password, dummyHash);
        return false;
    }
    return verifyPassword(password, storedHash);
}
