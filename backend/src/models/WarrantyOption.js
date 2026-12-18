import mongoose from 'mongoose';

/**
 * Warranty texts typed on quotations / estimates.
 * Every warranty that is used on a saved quotation/estimate (tick box on) or added
 * with "Save to list" is kept here once, so it can be suggested while typing next time.
 */
const warrantyOptionSchema = new mongoose.Schema({
    text: { type: String, required: true, trim: true, maxlength: 5000 },
    // Lower-case text with spaces squeezed, so the same warranty is stored only once
    key: { type: String, required: true, unique: true },
    useCount: { type: Number, default: 0 },
    lastUsedAt: { type: Date, default: Date.now },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

warrantyOptionSchema.index({ lastUsedAt: -1 });

const WarrantyOption = mongoose.models.WarrantyOption || mongoose.model('WarrantyOption', warrantyOptionSchema);
export default WarrantyOption;
