import mongoose from 'mongoose';
import PaysheetDraft from '../models/PaysheetDraft.js';

// Manual paysheet drafts (v79): unsaved typed days kept in the database, so leaving the page,
// closing the browser or using another computer does not lose them. "Save Sheet" still saves
// the real attendance; once the screen equals the saved days the paysheet clears its draft.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 400; // more than a year of days for one employee is never a real draft

const readRange = (src) => {
    const employeeId = String(src.employeeId || '');
    const startDate = String(src.startDate || '');
    const endDate = String(src.endDate || '');
    if (!mongoose.Types.ObjectId.isValid(employeeId)) return { error: 'Valid employeeId is required' };
    if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate) || startDate > endDate) {
        return { error: 'startDate and endDate (YYYY-MM-DD) are required' };
    }
    return { employeeId, startDate, endDate };
};

const inRange = (date, startDate, endDate) => date >= startDate && date <= endDate;

// @desc    Unsaved typed paysheet days of one employee inside a date range
// @route   GET /api/hr/manual-attendance/sheet-draft?employeeId=&startDate=&endDate=
export const getPaysheetDraft = async (req, res) => {
    try {
        const range = readRange(req.query);
        if (range.error) return res.status(400).json({ success: false, message: range.error });
        const doc = await PaysheetDraft.findOne({ employeeId: range.employeeId }).lean();
        const days = (doc?.days || []).filter(d => inRange(d.date, range.startDate, range.endDate));
        res.json({ success: true, data: { days, updatedAt: doc?.updatedAt || null } });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Replace the draft days inside a date range (days outside it are kept). Empty list = clear.
// @route   PUT /api/hr/manual-attendance/sheet-draft  { employeeId, startDate, endDate, days: [{date, local, base}] }
export const savePaysheetDraft = async (req, res) => {
    try {
        const range = readRange(req.body || {});
        if (range.error) return res.status(400).json({ success: false, message: range.error });
        const incoming = Array.isArray(req.body.days) ? req.body.days : [];
        const clean = [];
        const seen = new Set();
        for (const d of incoming) {
            const date = String(d?.date || '');
            if (!DATE_RE.test(date) || !inRange(date, range.startDate, range.endDate) || seen.has(date)) continue;
            if (!d.local || typeof d.local !== 'object') continue;
            seen.add(date);
            clean.push({ date, local: d.local, base: d.base && typeof d.base === 'object' ? d.base : null });
        }

        const doc = await PaysheetDraft.findOne({ employeeId: range.employeeId });
        const kept = (doc?.days || [])
            .filter(d => !inRange(d.date, range.startDate, range.endDate))
            .map(d => ({ date: d.date, local: d.local, base: d.base }));
        const days = [...kept, ...clean].sort((a, b) => a.date.localeCompare(b.date)).slice(-MAX_DAYS);

        if (!days.length) {
            if (doc) await PaysheetDraft.deleteOne({ _id: doc._id });
            return res.json({ success: true, data: { days: [] } });
        }
        await PaysheetDraft.updateOne(
            { employeeId: range.employeeId },
            { $set: { days, updatedBy: req.user?._id || null } },
            { upsert: true }
        );
        res.json({ success: true, data: { days: clean } });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
