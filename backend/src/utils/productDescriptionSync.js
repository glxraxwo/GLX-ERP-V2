import mongoose from 'mongoose';
import Product from '../models/Product.js';
import backupEmitter, { BACKUP_EVENTS } from './backupEventEmitter.js';

const MAX_DESCRIPTION_LENGTH = 2000; // matches Product.description maxlength

/**
 * When a user edits an item's description in the "Add Item" box of a
 * quotation / estimate / invoice, the frontend marks that line with
 * `saveDescriptionToProduct: true`. After the document is saved, copy the
 * edited description back onto the catalog product so the next time the
 * product is added it already carries the edit.
 *
 * Never throws: a failure here must not block saving the document.
 */
export const syncEditedProductDescriptions = async (items, userId) => {
    try {
        if (!Array.isArray(items) || items.length === 0) return 0;

        // Last line wins if the same product appears more than once.
        const updates = new Map();
        for (const item of items) {
            if (!item || item.saveDescriptionToProduct !== true) continue;
            const rawId = item.productId?._id || item.productId || item.product?._id || item.product;
            if (!rawId || !mongoose.isValidObjectId(rawId)) continue;
            const description = String(item.description ?? '').trim().slice(0, MAX_DESCRIPTION_LENGTH);
            updates.set(String(rawId), description);
        }
        if (updates.size === 0) return 0;

        let changed = 0;
        for (const [productId, description] of updates) {
            const result = await Product.updateOne(
                { _id: productId },
                { $set: { description, ...(userId ? { updatedBy: userId } : {}) } }
            );
            if (result.modifiedCount > 0) changed += 1;
        }

        if (changed > 0) backupEmitter.emit(BACKUP_EVENTS.PRODUCT_CHANGED);
        return changed;
    } catch (err) {
        console.error('[Product Description Sync Error]:', err.message);
        return 0;
    }
};
