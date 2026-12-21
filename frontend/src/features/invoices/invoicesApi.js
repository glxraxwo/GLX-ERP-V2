import api from '../../api/axios';

export const invoicesApi = {
    list: async (params = {}) => (await api.get('/invoices', { params })).data,
    getById: async (id) => (await api.get(`/invoices/${id}`)).data,
    // managerSms: 'yes' / 'no' when the user was already asked about the manager's SMS copy
    create: async (data, managerSms) =>
        (await api.post('/invoices', data, managerSms ? { headers: { 'X-Manager-Sms': managerSms } } : undefined)).data,
    createFromSalesOrder: async (data) => (await api.post('/invoices/from-sales-order', data)).data,
    changeStatus: async (id, status, reason) =>
        (await api.patch(`/invoices/${id}/status`, { status, reason })).data,
    delete: async (id) => (await api.delete(`/invoices/${id}`)).data,
    agingSummary: async (params = {}) => (await api.get('/invoices/aging/summary', { params })).data,
};