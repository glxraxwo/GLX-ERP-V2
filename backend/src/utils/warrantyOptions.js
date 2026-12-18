import WarrantyOption from '../models/WarrantyOption.js';

export const WARRANTY_MAX_LENGTH = 5000;

/** Same warranty text = same key (case and extra spaces ignored). */
export const warrantyKey = (text) => String(text || '').replace(/\r\n?/g, '\n').trim().replace(/[ \t]+/g, ' ').toLowerCase();

/**
 * Save a warranty text in the suggestion list (or mark it as used again).
 * Never throws: a failure here must not stop a quotation from saving.
 */
export const rememberWarranty = async (text, userId, { countUse = true } = {}) => {
    try {
        const clean = String(text || '').replace(/\r\n?/g, '\n').trim();
        if (!clean || clean.length > WARRANTY_MAX_LENGTH) return null;
        const key = warrantyKey(clean);
        return await WarrantyOption.findOneAndUpdate(
            { key },
            {
                $setOnInsert: { text: clean, key, createdBy: userId || undefined },
                $set: { lastUsedAt: new Date() },
                $inc: { useCount: countUse ? 1 : 0 },
            },
            { upsert: true, returnDocument: 'after' }
        ).lean();
    } catch (err) {
        console.warn('[warranty] could not save warranty suggestion:', err?.message);
        return null;
    }
};

/** Called after a quotation/estimate is saved: remember its warranty when the tick box is on. */
export const rememberDocumentWarranty = async (quotation, userId) => {
    if (!quotation || quotation.showWarranty !== true) return null;
    return rememberWarranty(quotation.warrantyCondition, userId);
};
