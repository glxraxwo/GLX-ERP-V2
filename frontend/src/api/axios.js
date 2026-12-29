import axios from 'axios';
import { getApiUrl } from './config';
import { askPaymentSms } from '../utils/paymentSmsWindow';
import { isManagerSmsRequest, getManagerPhone, askSendToManager, clearManagerPhoneCache } from '../utils/managerSmsPrompt';

const api = axios.create({
    baseURL: getApiUrl(),
    headers: {
        'Content-Type': 'application/json',
    },
});

// Attach JWT token and global date filter to every request
api.interceptors.request.use(
    (config) => {
        const token = localStorage.getItem('token');
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }

        // Apply global date filter if enabled
        const dateFilterEnabled = localStorage.getItem('dateFilterEnabled') === 'true';
        if (dateFilterEnabled && config.method === 'get') {
            const filterMonth = localStorage.getItem('filterMonth');
            const filterYear = localStorage.getItem('filterYear');

            if (filterMonth && filterYear && filterMonth !== 'ALL') {
                const year = parseInt(filterYear);
                const month = parseInt(filterMonth); // 1-indexed (Jan = 1)

                // Calculate start and end dates in UTC
                const startDate = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0)).toISOString();
                const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)).toISOString();

                // Paths that support date-range filtering
                const filterablePaths = [
                    '/sales-orders', '/purchase-orders', '/invoices', '/bills', 
                    '/payments', '/petty-cash', '/production-batches', '/grns', 
                    '/farm-harvests', '/damages', '/repairs', '/crm/inquiries', 
                    '/crm/quotations', '/attendance', '/payroll', '/audit-logs'
                ];

                const isFilterable = filterablePaths.some(path => config.url.includes(path));

                if (isFilterable) {
                    config.params = config.params || {};
                    // Only apply global filter if the specific request hasn't set custom date parameters
                    if (!config.params.startDate) config.params.startDate = startDate;
                    if (!config.params.endDate) config.params.endDate = endDate;
                }
            }
        }
        return config;
    },
    (error) => Promise.reject(error)
);

// Ask "Also send this SMS to the manager?" for every request that records a
// received payment or sends an SMS. Skipped when no manager number is saved
// in Settings. The answer goes to the backend in the X-Manager-Sms header.
api.interceptors.request.use(async (config) => {
    if (config.skipManagerSmsPrompt || config.headers?.['X-Manager-Sms']) return config;
    if (!isManagerSmsRequest(config)) return config;
    const managerPhone = await getManagerPhone(api);
    if (!managerPhone) {
        config.headers['X-Manager-Sms'] = 'no';
        return config;
    }
    const answer = await askSendToManager(managerPhone);
    if (answer === 'cancel') {
        // User backed out: stop the request so nothing is saved and no SMS goes out.
        // A response-like message is attached so existing catch blocks show a clear toast.
        const err = new axios.CanceledError('Cancelled. Nothing was saved and no SMS was sent.', 'ERR_CANCELED', config);
        err.response = { status: 499, data: { message: 'Cancelled. Nothing was saved and no SMS was sent.' }, config, headers: {} };
        throw err;
    }
    config.headers['X-Manager-Sms'] = answer === 'yes' ? 'yes' : 'no';
    return config;
});

// Handle API error responses globally
api.interceptors.response.use(
    async (response) => {
        // Settings saved -> reload the manager number next time it is needed
        if (String(response.config?.method).toLowerCase() === 'put' && /\/settings\/?$/.test(String(response.config?.url || '').split('?')[0])) {
            clearManagerPhoneCache();
        }
        // Payment saved: tell the user whether the receipt SMS really went to the customer
        const sms = response.data && typeof response.data === 'object' ? response.data.sms : null;
        if (sms && typeof sms === 'object' && sms.status) {
            import('react-hot-toast').then(({ default: toast }) => {
                if (sms.status === 'sent') {
                    toast.success(`Receipt SMS sent to ${sms.phone || 'customer'}`, { id: 'receipt-sms' });
                } else {
                    toast.error(`Receipt SMS NOT sent: ${sms.error || 'unknown error'}`, { id: 'receipt-sms', duration: 8000 });
                }
            }).catch(() => {});
        }
        // Payment saved or cancelled: ask before any SMS goes to the customer
        await askPaymentSms(response, api);
        return response;
    },
    (error) => {
        const status = error.response?.status;
        const message = error.response?.data?.message || error.message || 'An unexpected error occurred';

        // Customer-facing pages opened from SMS links (no login needed).
        // A 401 here must never clear the session or send the visitor to /login.
        const path = window.location.pathname || '';
        const isPublicPage = path.startsWith('/public/') || path.startsWith('/payslip/share/');
        const isPublicApi = String(error.config?.url || '').includes('/public/');

        if (status === 401 && (isPublicPage || isPublicApi)) {
            return Promise.reject(error);
        }

        if (status === 401) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            localStorage.removeItem('auth-storage'); // Reset Zustand persisted auth state
            if (window.location.pathname !== '/login') {
                // Come back to this same page after signing in again (not the App Hub).
                const back = window.location.pathname + window.location.search;
                window.location.href = `/login?next=${encodeURIComponent(back)}`;
            }
        } else if (status === 403) {
            import('react-hot-toast').then(({ default: toast }) => {
                toast.error(message || 'You do not have permission to perform this action.');
            }).catch(() => {});
        } else if (status >= 500) {
            import('react-hot-toast').then(({ default: toast }) => {
                toast.error(message || 'Server error. Please try again or contact support.');
            }).catch(() => {});
        }
        return Promise.reject(error);
    }
);

export default api;