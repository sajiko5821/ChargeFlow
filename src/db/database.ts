import type { CarData, ChargerDeal, ChargingSession } from '../types';
import { logger } from '../utils/logger';

const API_BASE = '/api';

async function readErrorMessage(res: Response): Promise<string | undefined> {
    try {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
            const body = (await res.json()) as { error?: unknown; details?: unknown };
            const errorText = typeof body.error === 'string' ? body.error : undefined;
            const detailsText = typeof body.details === 'string' ? body.details : undefined;
            if (errorText && detailsText) return `${errorText}: ${detailsText}`;
            return errorText || detailsText;
        }
        const text = (await res.text()).trim();
        return text || undefined;
    } catch {
        return undefined;
    }
}

async function apiFetch(
    path: string,
    init?: RequestInit,
    options?: { allowNotFound?: boolean; fallbackMessage?: string }
): Promise<Response> {
    const url = `${API_BASE}${path}`;
    const method = init?.method || 'GET';

    let res: Response;
    try {
        res = await fetch(url, init);
    } catch (err) {
        logger.connectionFailed('api', url, err, { method });
        throw err;
    }

    if (!res.ok && !(options?.allowNotFound && res.status === 404)) {
        const serverError = await readErrorMessage(res);
        logger.error('api', 'API request failed', {
            method,
            url,
            status: res.status,
            statusText: res.statusText || undefined,
            serverError,
        });
        const baseMessage = options?.fallbackMessage || `Request failed (${res.status})`;
        throw new Error(serverError ? `${baseMessage}: ${serverError}` : baseMessage);
    }

    return res;
}

// ── Car ──

export async function getCar(): Promise<CarData> {
    const res = await apiFetch('/car', undefined, { fallbackMessage: 'Failed to fetch car data' });
    return res.json();
}

export async function saveCarAndPersist(car: CarData): Promise<void> {
    await apiFetch(
        '/car',
        {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(car),
        },
        { fallbackMessage: 'Failed to save car data' }
    );
}

// ── Sessions ──

export async function getAllSessions(): Promise<ChargingSession[]> {
    const res = await apiFetch('/sessions', undefined, { fallbackMessage: 'Failed to fetch sessions' });
    return res.json();
}

export async function addSessionAndPersist(session: ChargingSession): Promise<void> {
    await apiFetch(
        '/sessions',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(session),
        },
        { fallbackMessage: 'Failed to save session' }
    );
}

export async function updateSessionAndPersist(session: ChargingSession): Promise<void> {
    await apiFetch(
        `/sessions/${session.id}`,
        {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                date: session.date,
                kWhCharged: session.kWhCharged,
                pricePerKWh: session.pricePerKWh,
                totalCost: session.totalCost,
                chargerDealId: session.chargerDealId,
                priceSource: session.priceSource,
                note: session.note,
            }),
        },
        { fallbackMessage: 'Failed to update session' }
    );
}

export async function deleteSessionAndPersist(id: string): Promise<void> {
    await apiFetch(
        `/sessions/${id}`,
        { method: 'DELETE' },
        { fallbackMessage: 'Failed to delete session' }
    );
}

// ── Charger Deals ──

export async function getAllDeals(): Promise<ChargerDeal[]> {
    const res = await apiFetch('/deals', undefined, {
        allowNotFound: true,
        fallbackMessage: 'Failed to fetch deals',
    });
    if (res.status === 404) {
        return [];
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
        return [];
    }

    const data = await res.json();
    return Array.isArray(data) ? data : [];
}

export async function addDealAndPersist(deal: Omit<ChargerDeal, 'id'>): Promise<void> {
    await apiFetch(
        '/deals',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(deal),
        },
        { fallbackMessage: 'Failed to save deal' }
    );
}

export async function updateDealAndPersist(deal: ChargerDeal): Promise<void> {
    await apiFetch(
        `/deals/${deal.id}`,
        {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: deal.name,
                pricePerKWh: deal.pricePerKWh,
                chargeType: deal.chargeType,
            }),
        },
        { fallbackMessage: 'Failed to update deal' }
    );
}

export async function deleteDealAndPersist(id: string): Promise<void> {
    await apiFetch(
        `/deals/${id}`,
        { method: 'DELETE' },
        { fallbackMessage: 'Failed to delete deal' }
    );
}

// ── Init (no-op, kept for compatibility) ──
export async function initDatabase(): Promise<void> {
    // Nothing to init – the server handles the database
}
