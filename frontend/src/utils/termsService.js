/**
 * Default Terms & Conditions for Invoices, Quotations and Estimates.
 *
 * The saved defaults live on the server (Settings.documentTerms) so every
 * computer and every user gets the same text. localStorage is only a cache so
 * the form can show the last known defaults instantly before the server answers.
 *
 * Defaults change ONLY when a user presses "Save" on the terms card and confirms.
 * Saving a document never changes the defaults by itself.
 */
import api from '../api/axios';

export const DEFAULT_TERMS = {
    conditionOfPayments: 'a). 0% Advance Payment with the firm Order.\nb). Balance Payment on Completion of Work',
    completionOfWork: '4 to 6 working Days after the Order Confirmation.',
    validityQuotation: '30 Working Days From the Issued Date..',
    warrantyCondition: 'a). Please See the Description..\nb). Warranty Will be Issued with the Invoice.',
    remarks: '',
};

export const TERMS_FIELDS = ['remarks', 'conditionOfPayments', 'completionOfWork', 'validityQuotation', 'warrantyCondition'];

const COMMON_STORAGE_KEY = 'glx_default_terms';
// Older builds kept a separate copy per document type. One shared default is used now,
// so these are cleared whenever new defaults are saved or loaded from the server.
const LEGACY_TYPE_KEYS = ['invoice', 'quotation', 'estimate'].map((t) => `glx_default_terms_${t}`);

const normalizeTerms = (stored) => {
    const src = stored && typeof stored === 'object' ? stored : {};
    const out = {};
    TERMS_FIELDS.forEach((f) => {
        out[f] = typeof src[f] === 'string' ? src[f] : DEFAULT_TERMS[f];
    });
    return out;
};

const readJson = (key) => {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
};

const writeCache = (terms) => {
    try {
        localStorage.setItem(COMMON_STORAGE_KEY, JSON.stringify(terms));
        LEGACY_TYPE_KEYS.forEach((k) => localStorage.removeItem(k));
    } catch (e) {
        console.warn('Failed to cache default terms:', e);
    }
};

/**
 * Last known saved default terms (synchronous, from the local cache).
 * The docType argument is kept for older callers; the defaults are shared by all types.
 */
// eslint-disable-next-line no-unused-vars
export const getSavedTerms = (docType) => {
    try {
        const common = readJson(COMMON_STORAGE_KEY);
        if (common && typeof common === 'object') return normalizeTerms(common);
        // Fall back to an old per-type copy if this browser only has one of those.
        for (const k of LEGACY_TYPE_KEYS) {
            const legacy = readJson(k);
            if (legacy && typeof legacy === 'object') return normalizeTerms(legacy);
        }
    } catch (e) {
        console.warn('Failed to load saved terms from localStorage:', e);
    }
    return { ...DEFAULT_TERMS };
};

/**
 * Load the saved default terms from the server and refresh the local cache.
 * Returns the terms, or null when the server has none saved yet / is unreachable.
 */
export const fetchDefaultTerms = async () => {
    try {
        const { data } = await api.get('/settings/document-terms');
        const saved = data?.data;
        if (!saved || typeof saved !== 'object') return null;
        const terms = normalizeTerms(saved);
        writeCache(terms);
        return terms;
    } catch (e) {
        console.warn('Could not load default terms from server:', e?.message || e);
        return null;
    }
};

/**
 * Save new default terms on the server (throws on failure) and update the local cache.
 */
export const saveDefaultTerms = async (terms) => {
    const payload = normalizeTerms(terms);
    const { data } = await api.put('/settings/document-terms', payload);
    const saved = normalizeTerms(data?.data || payload);
    writeCache(saved);
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('glx_terms_updated', { detail: { terms: saved } }));
    }
    return saved;
};
