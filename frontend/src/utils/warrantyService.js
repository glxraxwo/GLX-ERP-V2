/**
 * Saved warranty texts for quotations / estimates (stored on the server).
 * - Every warranty used on a saved quotation/estimate (tick box on) is kept automatically.
 * - "Save to list" keeps a new warranty without saving a document.
 * - customerLast: warranty on this customer's last quotation/estimate/invoice.
 * - latest: warranty on the last document of any customer (used for new customers).
 */
import api from '../api/axios';

export const fetchWarrantyOptions = async ({ customerId, excludeId } = {}) => {
    const params = {};
    if (customerId) params.customerId = customerId;
    if (excludeId) params.excludeId = excludeId;
    const { data } = await api.get('/settings/warranty-options', { params });
    const d = data?.data || {};
    return {
        options: Array.isArray(d.options) ? d.options : [],
        customerLast: d.customerLast || null, // this customer's own last warranty
        latest: d.latest || null,             // last warranty used on any document
    };
};

export const addWarrantyOption = async (text) => {
    const { data } = await api.post('/settings/warranty-options', { text });
    return data?.data;
};

export const deleteWarrantyOption = async (id) => {
    await api.delete(`/settings/warranty-options/${id}`);
};

/** Same rule as the server: case and extra spaces ignored. */
export const warrantyKey = (text) => String(text || '').replace(/\r\n?/g, '\n').trim().replace(/[ \t]+/g, ' ').toLowerCase();
