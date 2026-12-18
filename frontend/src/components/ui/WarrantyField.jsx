import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ShieldCheck, ChevronDown, ChevronUp, BookmarkPlus, Trash2 } from 'lucide-react';
import { fetchWarrantyOptions, addWarrantyOption, deleteWarrantyOption, warrantyKey } from '../../utils/warrantyService';

/**
 * Warranty input for quotations / estimates.
 * - Tick box in front: the Warranty row is printed on the document ONLY when ticked.
 * - Big text box; while typing, saved warranties that match are suggested below it.
 * - "Saved warranties" lists every saved one; "Save to list" keeps a new one without saving the document.
 * Warranties used on saved quotations/estimates are added to the list by the server automatically.
 */
const MAX_SUGGESTIONS = 8;

export default function WarrantyField({
    enabled,
    onEnabledChange,
    value,
    onChange,
    docLabel = 'Quotation',
    modifiedTag = null,
    hint = null,
    refreshKey = 0,
}) {
    const [options, setOptions] = useState([]);
    const [loaded, setLoaded] = useState(false);
    const [isFocused, setIsFocused] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const [highlight, setHighlight] = useState(-1);
    const [confirmDeleteId, setConfirmDeleteId] = useState(null);
    const [isSaving, setIsSaving] = useState(false);
    const blurTimer = useRef(null);
    const textRef = useRef(null);
    const rootRef = useRef(null);

    useEffect(() => {
        let cancelled = false;
        fetchWarrantyOptions()
            .then(({ options: list }) => { if (!cancelled) { setOptions(list); setLoaded(true); } })
            .catch(() => { if (!cancelled) setLoaded(true); });
        return () => { cancelled = true; };
    }, [refreshKey]);

    useEffect(() => () => clearTimeout(blurTimer.current), []);

    // The "Saved warranties" list (and a pending delete) stays open until the user clicks outside this field
    useEffect(() => {
        if (!showAll && !confirmDeleteId) return undefined;
        const onDown = (e) => {
            if (rootRef.current && !rootRef.current.contains(e.target)) { setShowAll(false); setConfirmDeleteId(null); }
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [showAll, confirmDeleteId]);

    const currentKey = warrantyKey(value);
    const isSavedAlready = !currentKey || options.some((o) => warrantyKey(o.text) === currentKey);

    // Saved warranties that contain every word typed so far (newest used first)
    const suggestions = useMemo(() => {
        const typed = String(value || '').trim().toLowerCase();
        const words = typed.split(/\s+/).filter(Boolean);
        return options.filter((o) => {
            const k = warrantyKey(o.text);
            if (k === currentKey) return false;
            if (!words.length) return true;
            return words.every((w) => k.includes(w));
        }).slice(0, MAX_SUGGESTIONS);
    }, [options, value, currentKey]);

    const listToShow = showAll ? options : suggestions;
    const isListOpen = enabled && (showAll || (isFocused && suggestions.length > 0));

    useEffect(() => { setHighlight(-1); }, [value, showAll]);

    const pick = (opt) => {
        onChange(opt.text);
        setShowAll(false);
        setIsFocused(false);
        setHighlight(-1);
        toast.success('Warranty added', { id: 'warranty-picked' });
    };

    const handleSaveToList = async () => {
        const text = String(value || '').trim();
        if (!text) return;
        setIsSaving(true);
        try {
            const saved = await addWarrantyOption(text);
            if (saved) {
                setOptions((prev) => [saved, ...prev.filter((o) => warrantyKey(o.text) !== warrantyKey(saved.text))]);
            }
            toast.success('Warranty saved. It will be suggested next time.');
        } catch (err) {
            toast.error(err?.response?.data?.message || 'Could not save the warranty');
        } finally {
            setIsSaving(false);
        }
    };

    const handleDelete = async (opt) => {
        try {
            await deleteWarrantyOption(opt._id);
            setOptions((prev) => prev.filter((o) => o._id !== opt._id));
            setConfirmDeleteId(null);
            toast.success('Warranty deleted from the saved list');
        } catch (err) {
            toast.error(err?.response?.data?.message || 'Could not remove the warranty');
        }
    };

    const handleKeyDown = (e) => {
        if (!isListOpen || !listToShow.length) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlight((h) => Math.min(listToShow.length - 1, h + 1));
        } else if (e.key === 'ArrowUp' && highlight >= 0) {
            e.preventDefault();
            setHighlight((h) => h - 1);
        } else if (e.key === 'Enter' && highlight >= 0) {
            e.preventDefault();
            pick(listToShow[highlight]);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            setShowAll(false);
            setIsFocused(false);
        }
    };

    return (
        <div ref={rootRef} className="md:col-span-2" data-warranty-field="1">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                        type="checkbox"
                        data-warranty-toggle="1"
                        className="w-4 h-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                        checked={Boolean(enabled)}
                        onChange={(e) => onEnabledChange(e.target.checked)}
                    />
                    <span className="flex items-center gap-1.5 text-xs font-bold text-gray-700 dark:text-slate-200 uppercase">
                        <ShieldCheck size={14} className={enabled ? 'text-emerald-600' : 'text-gray-400'} />
                        Warranty
                    </span>
                    {enabled && modifiedTag}
                </label>
                {enabled && (
                    <div className="flex items-center gap-1.5">
                        {!isSavedAlready && (
                            <button
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={handleSaveToList}
                                disabled={isSaving}
                                className="flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 disabled:opacity-60"
                                title="Keep this warranty so it is suggested next time"
                            >
                                <BookmarkPlus size={12} />
                                {isSaving ? 'Saving...' : 'Save to list'}
                            </button>
                        )}
                        <button
                            type="button"
                            data-warranty-browse="1"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => { setShowAll((s) => !s); setConfirmDeleteId(null); }}
                            className="flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-gray-300 text-gray-700 bg-white hover:bg-gray-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-700"
                        >
                            Saved warranties{loaded ? ` (${options.length})` : ''}
                            {showAll ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        </button>
                    </div>
                )}
            </div>

            {enabled ? (
                <div className="relative">
                    <textarea
                        ref={textRef}
                        rows={5}
                        data-warranty-input="1"
                        className="w-full px-3 py-2.5 border border-gray-300 dark:border-slate-700 rounded-lg text-sm leading-relaxed bg-white dark:bg-slate-900 text-gray-900 dark:text-white focus:ring-1 focus:ring-emerald-500 outline-none resize-y min-h-[120px]"
                        placeholder={'Type the warranty. Saved warranties are suggested as you type.\ne.g. 10 Years For Body Structure, 03 Years For All Doors.'}
                        value={value}
                        onChange={(e) => { setShowAll(false); setIsFocused(true); onChange(e.target.value); }}
                        onClick={() => setIsFocused(true)}
                        onFocus={() => { clearTimeout(blurTimer.current); setIsFocused(true); }}
                        onBlur={() => { blurTimer.current = setTimeout(() => setIsFocused(false), 150); }}
                        onKeyDown={handleKeyDown}
                    />
                    {hint && <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-300">{hint}</p>}

                    {/* Shown in the page flow (not floating), so a card with overflow:hidden cannot cut it off */}
                    {isListOpen && (
                        <div
                            data-warranty-suggestions="1"
                            className="relative z-10 mt-1 max-h-80 overflow-y-auto overscroll-contain rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg"
                            onMouseDown={(e) => e.preventDefault()}
                        >
                            <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-gray-500 dark:text-slate-400 border-b border-gray-100 dark:border-slate-800">
                                {showAll ? 'All saved warranties' : 'Suggestions - click to use'}
                            </div>
                            {listToShow.length === 0 && (
                                <div className="px-3 py-3 text-xs text-gray-500">No saved warranties yet. Type one and press "Save to list", or save the {docLabel.toLowerCase()}.</div>
                            )}
                            {listToShow.map((opt, i) => (
                                <div
                                    key={opt._id || i}
                                    className={`group flex items-start gap-2 px-3 py-2 border-b last:border-b-0 border-gray-100 dark:border-slate-800 cursor-pointer ${highlight === i ? 'bg-emerald-50 dark:bg-emerald-950/40' : 'hover:bg-gray-50 dark:hover:bg-slate-800/60'}`}
                                    onClick={() => pick(opt)}
                                    data-warranty-option="1"
                                >
                                    <div className="flex-1 min-w-0 text-xs text-gray-800 dark:text-slate-200 whitespace-pre-line line-clamp-4">{opt.text}</div>
                                    {confirmDeleteId === opt._id ? (
                                        <span data-warranty-confirm="1" className="flex items-center gap-1.5 flex-shrink-0 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-md px-2 py-1" onClick={(e) => e.stopPropagation()}>
                                            <span className="text-[11px] text-red-700 dark:text-red-300 font-semibold">Delete this warranty?</span>
                                            <button type="button" data-warranty-delete-yes="1" className="px-2 py-0.5 rounded text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700" onClick={() => handleDelete(opt)}>Delete</button>
                                            <button type="button" className="px-2 py-0.5 rounded text-[11px] font-semibold text-gray-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-gray-300 dark:border-slate-600 hover:bg-gray-50" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                                        </span>
                                    ) : (
                                        <button
                                            type="button"
                                            data-warranty-delete="1"
                                            title="Delete from saved warranties"
                                            className="flex-shrink-0 flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 border border-transparent hover:border-red-200"
                                            onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(opt._id); }}
                                        >
                                            <Trash2 size={13} />
                                            Delete
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            ) : (
                <p className="text-[11px] text-gray-500 dark:text-slate-400 italic">
                    Tick the box to add a warranty. Without the tick, no Warranty is shown on this {docLabel.toLowerCase()}.
                </p>
            )}
        </div>
    );
}
