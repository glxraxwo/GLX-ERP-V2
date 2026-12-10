import asyncHandler from 'express-async-handler';
import Settings from '../models/Settings.js';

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
