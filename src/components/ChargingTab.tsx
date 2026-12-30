import { useState, useMemo } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
    Plus,
    Zap,
    TrendingUp,
    Edit3,
    Trash2,
    X,
    ChevronDown,
} from 'lucide-react';
import type { ChargerDeal, ChargingSession } from '../types';
import { useI18n } from '../i18n/I18nContext';
import { logger } from '../utils/logger';

interface ChargingTabProps {
    sessions: ChargingSession[];
    deals: ChargerDeal[];
    onAddSession: (session: ChargingSession) => Promise<void>;
    onUpdateSession: (session: ChargingSession) => Promise<void>;
    onDeleteSession: (id: string) => Promise<void>;
}

export function ChargingTab({ sessions, deals, onAddSession, onUpdateSession, onDeleteSession }: ChargingTabProps) {
    const [showForm, setShowForm] = useState(false);
    const [kWh, setKWh] = useState('');
    const [dealOrCustomInput, setDealOrCustomInput] = useState('');
    const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
    const [note, setNote] = useState('');
    const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
    const [editKWh, setEditKWh] = useState('');
    const [editDealOrCustomInput, setEditDealOrCustomInput] = useState('');
    const [editDate, setEditDate] = useState('');
    const [editNote, setEditNote] = useState('');
    const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
    const [expandedMonths, setExpandedMonths] = useState<Set<string>>(() => {
        const now = new Date();
        const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        return new Set([key]);
    });
    const { t, locale } = useI18n();

    const localeTag = locale === 'de' ? 'de-DE' : 'en-US';

    const formatCurrency = (value: number): string =>
        value.toLocaleString(localeTag, { style: 'currency', currency: 'EUR' });

    const formatDate = (isoDate: string): string =>
        new Date(isoDate).toLocaleDateString(localeTag, { day: '2-digit', month: '2-digit', year: 'numeric' });

    const normalizedDealOrCustomInput = dealOrCustomInput.trim().toLowerCase();
    const selectedDeal = useMemo(
        () => deals.find((deal) => deal.name.trim().toLowerCase() === normalizedDealOrCustomInput),
        [deals, normalizedDealOrCustomInput],
    );
    const parsedCustomPrice = parseFloat(dealOrCustomInput.replace(',', '.'));
    const hasCustomPrice = Number.isFinite(parsedCustomPrice) && parsedCustomPrice > 0;
    const effectivePricePerKWh = hasCustomPrice
        ? parsedCustomPrice
        : selectedDeal?.pricePerKWh;
    const priceSource = hasCustomPrice ? 'custom' : (selectedDeal ? 'deal' : undefined);

    const normalizedEditDealOrCustomInput = editDealOrCustomInput.trim().toLowerCase();
    const selectedEditDeal = useMemo(
        () => deals.find((deal) => deal.name.trim().toLowerCase() === normalizedEditDealOrCustomInput),
        [deals, normalizedEditDealOrCustomInput],
    );
    const parsedEditCustomPrice = parseFloat(editDealOrCustomInput.replace(',', '.'));
    const hasEditCustomPrice = Number.isFinite(parsedEditCustomPrice) && parsedEditCustomPrice > 0;
    const effectiveEditPricePerKWh = hasEditCustomPrice
        ? parsedEditCustomPrice
        : selectedEditDeal?.pricePerKWh;
    const editPriceSource = hasEditCustomPrice ? 'custom' : (selectedEditDeal ? 'deal' : undefined);

    // Current month stats
    const now = new Date();
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const currentMonthLabel = `${t.months[now.getMonth()]} ${now.getFullYear()}`;

    const currentMonthStats = useMemo(() => {
        const monthSessions = sessions.filter((s) => {
            const d = new Date(s.date);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` === currentMonthKey;
        });
        const totalCost = monthSessions.reduce((sum, s) => sum + s.totalCost, 0);
        const totalKWh = monthSessions.reduce((sum, s) => sum + s.kWhCharged, 0);
        return { totalCost, totalKWh, count: monthSessions.length };
    }, [sessions, currentMonthKey]);

    const sessionsByMonth = useMemo(() => {
        const sorted = [...sessions].sort((a, b) => b.date.localeCompare(a.date));
        const groups = new Map<string, { label: string; sessions: ChargingSession[]; totalCost: number; totalKWh: number }>();

        for (const session of sorted) {
            const d = new Date(session.date);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            if (!groups.has(key)) {
                const label = `${t.months[d.getMonth()]} ${d.getFullYear()}`;
                groups.set(key, { label, sessions: [], totalCost: 0, totalKWh: 0 });
            }
            const group = groups.get(key)!;
            group.sessions.push(session);
            group.totalCost = Math.round((group.totalCost + session.totalCost) * 100) / 100;
            group.totalKWh = Math.round((group.totalKWh + session.kWhCharged) * 100) / 100;
        }

        return Array.from(groups.entries()).sort(([a], [b]) => b.localeCompare(a));
    }, [sessions, t.months]);

    const toggleMonth = (monthKey: string) => {
        setExpandedMonths((prev) => {
            const next = new Set(prev);
            if (next.has(monthKey)) {
                next.delete(monthKey);
            } else {
                next.add(monthKey);
            }
            return next;
        });
    };

    const handleAddSession = async () => {
        const kWhNum = parseFloat(kWh.replace(',', '.'));
        const priceNum = effectivePricePerKWh ?? NaN;
        if (isNaN(kWhNum) || isNaN(priceNum) || kWhNum <= 0 || priceNum <= 0) return;

        const totalCost = Math.round(kWhNum * priceNum * 100) / 100;

        const newSession: ChargingSession = {
            id: uuidv4(),
            date,
            kWhCharged: kWhNum,
            pricePerKWh: priceNum,
            totalCost,
            chargerDealId: selectedDeal?.id,
            chargerDealName: selectedDeal?.name,
            priceSource,
            note: note.trim() || undefined,
        };

        try {
            await onAddSession(newSession);
            setKWh('');
            setDealOrCustomInput('');
            setDate(new Date().toISOString().slice(0, 10));
            setNote('');
            setShowForm(false);
        } catch (err) {
            logger.error('ui', 'Failed to save charging session', { action: 'add_session', sessionId: newSession.id }, err);
            alert(t.errorSavingSession);
        }
    };

    const handleDelete = async (id: string) => {
        try {
            await onDeleteSession(id);
        } catch (err) {
            logger.error('ui', 'Failed to delete charging session', { action: 'delete_session', sessionId: id }, err);
        }
        if (editingSessionId === id) {
            setEditingSessionId(null);
        }
        setDeleteConfirm(null);
    };

    const startEdit = (session: ChargingSession) => {
        setEditingSessionId(session.id);
        setEditDate(session.date);
        setEditKWh(String(session.kWhCharged));
        setEditDealOrCustomInput(session.chargerDealName ?? String(session.pricePerKWh));
        setEditNote(session.note ?? '');
        setDeleteConfirm(null);
    };

    const cancelEdit = () => {
        setEditingSessionId(null);
        setEditDate('');
        setEditKWh('');
        setEditDealOrCustomInput('');
        setEditNote('');
    };

    const handleUpdateSession = async (id: string) => {
        const kWhNum = parseFloat(editKWh.replace(',', '.'));
        const priceNum = effectiveEditPricePerKWh ?? NaN;
        if (isNaN(kWhNum) || isNaN(priceNum) || kWhNum <= 0 || priceNum <= 0 || !editDate) return;

        const updatedSession: ChargingSession = {
            id,
            date: editDate,
            kWhCharged: kWhNum,
            pricePerKWh: priceNum,
            totalCost: Math.round(kWhNum * priceNum * 100) / 100,
            chargerDealId: selectedEditDeal?.id,
            chargerDealName: selectedEditDeal?.name,
            priceSource: editPriceSource,
            note: editNote.trim() || undefined,
        };

        try {
            await onUpdateSession(updatedSession);
            cancelEdit();
        } catch (err) {
            logger.error('ui', 'Failed to update charging session', { action: 'update_session', sessionId: id }, err);
            alert(t.errorSavingSession);
        }
    };

    return (
        <div className="p-4 space-y-5 pb-24">
            {/* Current Month Summary Cards */}
            <div className="grid grid-cols-2 gap-3">
                <div className="bg-[var(--color-card)] rounded-2xl p-4 shadow-sm border border-[var(--color-border)]">
                    <div className="flex items-center gap-2 mb-1">
                        <TrendingUp size={16} className="text-[var(--color-primary)]" />
                        <span className="text-xs text-[var(--color-text-muted)]">{t.total}</span>
                    </div>
                    <p className="text-lg font-bold">{formatCurrency(currentMonthStats.totalCost)}</p>
                    <p className="text-xs text-[var(--color-text-muted)]">{currentMonthLabel} · {currentMonthStats.count} {t.charges}</p>
                </div>
                <div className="bg-[var(--color-card)] rounded-2xl p-4 shadow-sm border border-[var(--color-border)]">
                    <div className="flex items-center gap-2 mb-1">
                        <Zap size={16} className="text-[var(--color-accent)]" />
                        <span className="text-xs text-[var(--color-text-muted)]">{t.energy}</span>
                    </div>
                    <p className="text-lg font-bold">{currentMonthStats.totalKWh.toFixed(1)} kWh</p>
                    <p className="text-xs text-[var(--color-text-muted)]">
                        ⌀ {currentMonthStats.totalKWh > 0 ? (currentMonthStats.totalCost / currentMonthStats.totalKWh).toFixed(2) : '0.00'} €/kWh
                    </p>
                </div>
            </div>

            {/* Add Button */}
            {!showForm && (
                <button
                    onClick={() => setShowForm(true)}
                    className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-[var(--color-primary)] text-white font-medium shadow-sm active:scale-[0.98] transition-transform"
                >
                    <Plus size={20} />
                    {t.addChargingSession}
                </button>
            )}

            {/* Add Form */}
            {showForm && (
                <div className="bg-[var(--color-card)] rounded-2xl p-5 shadow-sm border border-[var(--color-border)] space-y-4">
                    <div className="flex items-center justify-between mb-1">
                        <h3 className="font-semibold text-base">{t.newChargingSession}</h3>
                        <button onClick={() => setShowForm(false)} className="p-1 text-[var(--color-text-muted)]">
                            <X size={20} />
                        </button>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1.5">
                            {t.date}
                        </label>
                        <input
                            type="date"
                            value={date}
                            onChange={(e) => setDate(e.target.value)}
                            className="w-full min-w-0 appearance-none px-4 py-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] text-base focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] focus:border-transparent"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1.5">
                                {t.charged}
                            </label>
                            <input
                                type="number"
                                inputMode="decimal"
                                value={kWh}
                                onChange={(e) => setKWh(e.target.value)}
                                placeholder={t.chargedPlaceholder}
                                className="w-full px-4 py-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] text-base focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] focus:border-transparent"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1.5">
                                {t.chargerDeal} / {t.customCostPerKWh}
                            </label>
                            <input
                                type="text"
                                list="deal-or-custom-options"
                                value={dealOrCustomInput}
                                onChange={(e) => setDealOrCustomInput(e.target.value)}
                                placeholder={t.customCostPerKWhPlaceholder}
                                className="w-full px-4 py-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] text-base focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] focus:border-transparent"
                            />
                            <datalist id="deal-or-custom-options">
                                {deals.map((deal) => (
                                    <option
                                        key={deal.id}
                                        value={deal.name}
                                        label={`${deal.pricePerKWh.toFixed(2)} €/kWh · ${
                                            deal.chargeType === 'ac'
                                                ? t.chargeTypeAc
                                                : deal.chargeType === 'dc'
                                                ? t.chargeTypeDc
                                                : t.chargeTypeBoth
                                        }`}
                                    />
                                ))}
                            </datalist>
                        </div>
                    </div>

                    {kWh && effectivePricePerKWh && (
                        <div className="bg-[var(--color-highlight)] rounded-xl p-3 text-center">
                            <span className="text-sm text-[var(--color-text-muted)]">{t.cost}: </span>
                            <span className="font-bold text-[var(--color-primary)]">
                                {formatCurrency((parseFloat(kWh) || 0) * (effectivePricePerKWh || 0))}
                            </span>
                        </div>
                    )}

                    <div>
                        <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1.5">
                            {t.noteOptional}
                        </label>
                        <input
                            type="text"
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            placeholder={t.notePlaceholder}
                            className="w-full px-4 py-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] text-base focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] focus:border-transparent"
                        />
                    </div>

                    <button
                        onClick={handleAddSession}
                        disabled={!kWh || !effectivePricePerKWh || parseFloat(kWh) <= 0 || effectivePricePerKWh <= 0}
                        className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-[var(--color-accent)] text-white font-medium disabled:opacity-40 active:scale-95 transition-transform"
                    >
                        <Zap size={18} />
                        {t.save}
                    </button>
                </div>
            )}

            {/* Sessions grouped by month */}
            {sessions.length > 0 && (
                <div>
                    <h3 className="font-semibold text-base mb-3">{t.allSessions}</h3>
                    {sessionsByMonth.map(([monthKey, { label, sessions: monthSessions, totalCost, totalKWh }]) => {
                        const isOpen = expandedMonths.has(monthKey);
                        return (
                            <div key={monthKey}>
                                {/* Sticky month header */}
                                <button
                                    onClick={() => toggleMonth(monthKey)}
                                    className="sticky top-0 z-10 w-full flex items-center justify-between px-1 py-2.5 bg-[var(--color-bg)] border-b border-[var(--color-border)] text-left"
                                >
                                    <div className="flex items-center gap-2">
                                        <ChevronDown
                                            size={16}
                                            className={`text-[var(--color-text-muted)] transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`}
                                        />
                                        <span className="font-semibold text-sm">{label}</span>
                                        <span className="text-xs text-[var(--color-text-muted)]">
                                            {monthSessions.length} {t.charges}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-3 text-xs text-[var(--color-text-muted)]">
                                        <span>{totalKWh.toFixed(1)} kWh</span>
                                        <span className="font-semibold text-[var(--color-primary)] text-sm">
                                            {formatCurrency(totalCost)}
                                        </span>
                                    </div>
                                </button>

                                {/* Month sessions */}
                                {isOpen && (
                                    <div className="space-y-2 pt-2 pb-3">
                                        {monthSessions.map((session) => (
                                            <div
                                                key={session.id}
                                                className="bg-[var(--color-card)] rounded-xl p-4 shadow-sm border border-[var(--color-border)]"
                                            >
                                                {editingSessionId === session.id ? (
                                                    <div className="space-y-3">
                                                        <div>
                                                            <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1.5">
                                                                {t.date}
                                                            </label>
                                                            <input
                                                                type="date"
                                                                value={editDate}
                                                                onChange={(e) => setEditDate(e.target.value)}
                                                                className="w-full px-4 py-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] text-base focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] focus:border-transparent"
                                                            />
                                                        </div>

                                                        <div className="grid grid-cols-2 gap-3">
                                                            <div>
                                                                <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1.5">
                                                                    {t.charged}
                                                                </label>
                                                                <input
                                                                    type="number"
                                                                    inputMode="decimal"
                                                                    value={editKWh}
                                                                    onChange={(e) => setEditKWh(e.target.value)}
                                                                    placeholder={t.chargedPlaceholder}
                                                                    className="w-full px-4 py-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] text-base focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] focus:border-transparent"
                                                                />
                                                            </div>
                                                            <div>
                                                                <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1.5">
                                                                    {t.chargerDeal} / {t.customCostPerKWh}
                                                                </label>
                                                                <input
                                                                    type="text"
                                                                    list="edit-deal-or-custom-options"
                                                                    value={editDealOrCustomInput}
                                                                    onChange={(e) => setEditDealOrCustomInput(e.target.value)}
                                                                    placeholder={t.customCostPerKWhPlaceholder}
                                                                    className="w-full px-4 py-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] text-base focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] focus:border-transparent"
                                                                />
                                                                <datalist id="edit-deal-or-custom-options">
                                                                    {deals.map((deal) => (
                                                                        <option
                                                                            key={deal.id}
                                                                            value={deal.name}
                                                                            label={`${deal.pricePerKWh.toFixed(2)} €/kWh · ${
                                                                                (() => {
                                                                                    const type = deal.chargeType.toLowerCase();
                                                                                    if (type === 'ac') return t.chargeTypeAc;
                                                                                    if (type === 'dc') return t.chargeTypeDc;
                                                                                    if (type === 'both') return t.chargeTypeBoth;
                                                                                    return deal.chargeType.toUpperCase();
                                                                                })()
                                                                            }`}
                                                                        />
                                                                    ))}
                                                                </datalist>
                                                            </div>
                                                        </div>

                                                        <div>
                                                            <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1.5">
                                                                {t.noteOptional}
                                                            </label>
                                                            <input
                                                                type="text"
                                                                value={editNote}
                                                                onChange={(e) => setEditNote(e.target.value)}
                                                                placeholder={t.notePlaceholder}
                                                                className="w-full px-4 py-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text)] text-base focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] focus:border-transparent"
                                                            />
                                                        </div>

                                                        <div className="flex gap-2">
                                                            <button
                                                                onClick={cancelEdit}
                                                                className="flex-1 py-2.5 rounded-xl border border-[var(--color-border)] text-[var(--color-text)] font-medium active:scale-95 transition-transform"
                                                            >
                                                                {t.cancel}
                                                            </button>
                                                            <button
                                                                onClick={() => handleUpdateSession(session.id)}
                                                                disabled={!editDate || !editKWh || !effectiveEditPricePerKWh || parseFloat(editKWh) <= 0 || effectiveEditPricePerKWh <= 0}
                                                                className="flex-1 py-2.5 rounded-xl bg-[var(--color-primary)] text-white font-medium disabled:opacity-40 active:scale-95 transition-transform"
                                                            >
                                                                {t.save}
                                                            </button>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="flex items-center justify-between gap-3">
                                                        <div className="flex-1 min-w-0">
                                                            <div className="flex items-center gap-2">
                                                                <span className="text-sm font-medium">{formatDate(session.date)}</span>
                                                                <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--color-highlight)] text-[var(--color-primary)]">
                                                                    {session.kWhCharged} kWh
                                                                </span>
                                                            </div>
                                                            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                                                                {session.pricePerKWh.toFixed(2)} €/kWh
                                                                {session.chargerDealName && ` · ${t.dealLabel}: ${session.chargerDealName}`}
                                                                {session.note && ` · ${session.note}`}
                                                            </p>
                                                        </div>
                                                        <div className="flex items-center gap-2">
                                                            <span className="font-semibold text-sm whitespace-nowrap">
                                                                {formatCurrency(session.totalCost)}
                                                            </span>
                                                            <button
                                                                onClick={() => startEdit(session)}
                                                                className="p-1.5 rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-highlight-muted)] active:scale-90 transition-transform"
                                                            >
                                                                <Edit3 size={14} />
                                                            </button>
                                                            {deleteConfirm === session.id ? (
                                                                <div className="flex gap-1">
                                                                    <button
                                                                        onClick={() => handleDelete(session.id)}
                                                                        className="p-1.5 rounded-lg bg-[var(--color-highlight-danger)] text-[var(--color-danger)] active:scale-90 transition-transform"
                                                                    >
                                                                        <Trash2 size={14} />
                                                                    </button>
                                                                    <button
                                                                        onClick={() => setDeleteConfirm(null)}
                                                                        className="p-1.5 rounded-lg bg-[var(--color-highlight-muted)] text-[var(--color-text-muted)] active:scale-90 transition-transform"
                                                                    >
                                                                        <X size={14} />
                                                                    </button>
                                                                </div>
                                                            ) : (
                                                                <button
                                                                    onClick={() => setDeleteConfirm(session.id)}
                                                                    className="p-1.5 rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-highlight-muted)] active:scale-90 transition-transform"
                                                                >
                                                                    <Trash2 size={14} />
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {sessions.length === 0 && !showForm && (
                <div className="text-center py-12 text-[var(--color-text-muted)]">
                    <Zap size={48} className="mx-auto mb-3 opacity-30" />
                    <p className="font-medium">{t.noSessionsYet}</p>
                    <p className="text-sm mt-1">{t.addFirstSession}</p>
                </div>
            )}
        </div>
    );
}
