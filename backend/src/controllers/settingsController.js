import asyncHandler from 'express-async-handler';
import Settings from '../models/Settings.js';
import mongoose from 'mongoose';
import WarrantyOption from '../models/WarrantyOption.js';
import Quotation from '../models/Quotation.js';
import Invoice from '../models/Invoice.js';
import { rememberWarranty, WARRANTY_MAX_LENGTH } from '../utils/warrantyOptions.js';

// @desc    Get system settings
// @route   GET /api/settings
// @access  Private
export const getSettings = asyncHandler(async (req, res) => {
    let settings = await Settings.findOne();
    if (!settings) {
        settings = await Settings.create({ companyName: 'GLX INDUSTRIES' });
    }
    if (!settings.appHubPinnedPaths) {
        settings.appHubPinnedPaths = ['/invoices', '/customers', '/pos'];
    }
    res.json({ success: true, data: settings });
});

// @desc    Update system settings
// @route   PUT /api/settings
// @access  Private/Admin
export const updateSettings = asyncHandler(async (req, res) => {
    if (req.body.bossSignature && req.body.bossSignature.length > 3 * 1024 * 1024) {
        res.status(400);
        throw new Error('Signature image payload exceeds maximum allowed size (2MB)');
    }

    if (req.body.companySeal && req.body.companySeal.length > 3 * 1024 * 1024) {
        res.status(400);
        throw new Error('Company seal image payload exceeds maximum allowed size (2MB)');
    }

    if (req.body.quotationCustomTemplateUrl && req.body.quotationCustomTemplateUrl.length > 8 * 1024 * 1024) {
        res.status(400);
        throw new Error('Quotation template image payload exceeds maximum allowed size (5MB)');
    }

    if (req.body.invoiceCustomTemplateUrl && req.body.invoiceCustomTemplateUrl.length > 8 * 1024 * 1024) {
        res.status(400);
        throw new Error('Invoice template image payload exceeds maximum allowed size (5MB)');
    }

    let settings = await Settings.findOne();
    
    if (!settings) {
        settings = new Settings(req.body);
    } else {
        Object.assign(settings, req.body);
    }

    settings.updatedBy = req.user._id;
    await settings.save();

    res.json({ success: true, data: settings });
});

const TERMS_FIELDS = ['remarks', 'conditionOfPayments', 'completionOfWork', 'validityQuotation', 'warrantyCondition'];
const TERMS_MAX_LENGTH = 5000;

const pickSavedTerms = (settings) => {
    const t = settings?.documentTerms;
    if (!t || !t.updatedAt) return null; // nothing saved yet -> frontend uses built-in defaults
    const out = {};
    TERMS_FIELDS.forEach((f) => { out[f] = typeof t[f] === 'string' ? t[f] : ''; });
    out.updatedAt = t.updatedAt;
    return out;
};

// @desc    Get the saved default Terms & Conditions for new invoices/quotations/estimates
// @route   GET /api/settings/document-terms
// @access  Private
export const getDocumentTerms = asyncHandler(async (req, res) => {
    const settings = await Settings.findOne().select('documentTerms').lean();
    res.json({ success: true, data: pickSavedTerms(settings) });
});

// @desc    Save new default Terms & Conditions (used by every new document after this)
// @route   PUT /api/settings/document-terms
// @access  Private (anyone who can create/edit sales documents)
export const updateDocumentTerms = asyncHandler(async (req, res) => {
    const body = req.body || {};
    const terms = {};
    for (const f of TERMS_FIELDS) {
        const v = body[f];
        if (v !== undefined && v !== null && typeof v !== 'string') {
            res.status(400);
            throw new Error(`${f} must be text`);
        }
        const text = typeof v === 'string' ? v : '';
        if (text.length > TERMS_MAX_LENGTH) {
            res.status(400);
            throw new Error(`${f} is too long (max ${TERMS_MAX_LENGTH} characters)`);
        }
        terms[f] = text;
    }

    let settings = await Settings.findOne();
    if (!settings) settings = new Settings({ companyName: 'GLX INDUSTRIES' });

    settings.documentTerms = { ...terms, updatedAt: new Date(), updatedBy: req.user?._id };
    await settings.save();

    res.json({ success: true, data: pickSavedTerms(settings) });
});

// ── Saved warranty texts (suggested while typing on quotations / estimates) ──

// @desc    Saved warranties, newest used first, plus the last warranty used for a customer
// @route   GET /api/settings/warranty-options?customerId=
// @access  Private
export const getWarrantyOptions = asyncHandler(async (req, res) => {
    const options = await WarrantyOption.find({})
        .sort({ lastUsedAt: -1 })
        .limit(300)
        .select('text useCount lastUsedAt')
        .lean();

    // Newest quotation, estimate or invoice (matching the filter) that printed a warranty
    const findLastWarranty = async (extra) => {
        const filter = { deletedAt: null, showWarranty: true, warrantyCondition: { $nin: [null, ''] }, ...extra };
        const [lastQuote, lastInvoice] = await Promise.all([
            Quotation.findOne(filter).sort({ updatedAt: -1 }).select('warrantyCondition quoteNumber documentType customerName updatedAt').lean(),
            Invoice.findOne(filter).sort({ updatedAt: -1 }).select('warrantyCondition invoiceNumber customerSnapshot updatedAt').lean(),
        ]);
        const useInvoice = lastInvoice && (!lastQuote || new Date(lastInvoice.updatedAt) > new Date(lastQuote.updatedAt));
        if (useInvoice) {
            return { text: lastInvoice.warrantyCondition, quoteNumber: lastInvoice.invoiceNumber || '', documentType: 'invoice', customerName: lastInvoice.customerSnapshot?.name || '', date: lastInvoice.updatedAt };
        }
        if (lastQuote) {
            return { text: lastQuote.warrantyCondition, quoteNumber: lastQuote.quoteNumber || '', documentType: lastQuote.documentType || 'quotation', customerName: lastQuote.customerName || '', date: lastQuote.updatedAt };
        }
        return null;
    };

    const { customerId, excludeId } = req.query;
    const exclude = excludeId && mongoose.Types.ObjectId.isValid(excludeId) ? { _id: { $ne: excludeId } } : {};
    // customerLast: this customer's own last warranty. latest: last warranty used on ANY document,
    // used for new customers or customers without one (Dilum, 17 Dec).
    const [customerLast, latest] = await Promise.all([
        customerId && mongoose.Types.ObjectId.isValid(customerId) ? findLastWarranty({ customerId, ...exclude }) : null,
        findLastWarranty(exclude),
    ]);

    res.json({ success: true, data: { options, customerLast, latest } });
});

// @desc    Add a warranty text to the saved list (without saving a document)
// @route   POST /api/settings/warranty-options
// @access  Private (anyone who can create/edit sales documents)
export const addWarrantyOption = asyncHandler(async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
        res.status(400);
        throw new Error('Warranty text is empty');
    }
    if (text.length > WARRANTY_MAX_LENGTH) {
        res.status(400);
        throw new Error(`Warranty is too long (max ${WARRANTY_MAX_LENGTH} characters)`);
    }
    const saved = await rememberWarranty(text, req.user?._id, { countUse: false });
    if (!saved) {
        res.status(500);
        throw new Error('Could not save the warranty');
    }
    res.status(201).json({ success: true, data: { _id: saved._id, text: saved.text, useCount: saved.useCount, lastUsedAt: saved.lastUsedAt } });
});

// @desc    Remove a warranty from the saved list (documents that used it are not changed)
// @route   DELETE /api/settings/warranty-options/:id
// @access  Private (anyone who can create/edit sales documents)
export const deleteWarrantyOption = asyncHandler(async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        res.status(400);
        throw new Error('Invalid id');
    }
    const removed = await WarrantyOption.findByIdAndDelete(req.params.id);
    if (!removed) {
        res.status(404);
        throw new Error('Warranty not found');
    }
    res.json({ success: true });
});
