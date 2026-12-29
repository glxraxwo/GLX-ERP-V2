/**
 * Opens the "Select Recipients & Send SMS" window (the same one invoices and quotations use)
 * after a customer payment is saved or cancelled. No payment SMS goes out unless the user
 * confirms it there.
 *
 * Called from the axios layer, so every payment screen gets it. The saved response is handed
 * back to the screen after the window closes, because some screens reload or navigate away.
 */
import { normalisePath } from './managerSmsPrompt';

let openWindow = null; // set by PaymentSmsHost while the app is on screen

export const setPaymentSmsWindow = (fn) => { openWindow = fn; };

const RULES = [
    { methods: ['post'], path: /^\/payments$/, kind: 'received', payment: (d) => (d?.data?.direction === 'received' ? d.data : null) },
    { methods: ['put', 'post'], path: /^\/payments\/[^/]+\/cancel$/, kind: 'cancelled', payment: (d) => (d?.data?.direction === 'received' ? d.data : null) },
    // Advance taken while converting a quotation to a project
    { methods: ['post'], path: /^\/crm\/quotations\/[^/]+\/convert-to-project$/, kind: 'received', payment: (d) => d?.advanceReceipt },
];

export const askPaymentSms = async (response, api) => {
    const method = String(response.config?.method || 'get').toLowerCase();
    if (method === 'get' || !openWindow) return;
    const path = normalisePath(response.config);
    const rule = RULES.find((r) => r.methods.includes(method) && r.path.test(path));
    const payment = rule?.payment(response.data);
    if (!payment?._id) return;
    try {
        const { data } = await api.post(`/payments/${payment._id}/sms-preview`, { kind: rule.kind });
        await openWindow(data.data);
    } catch (err) {
        // The payment itself is saved: never report it as failed because of the SMS window
        console.error('Payment SMS window:', err);
        const { default: toast } = await import('react-hot-toast');
        toast.error('Saved, but the SMS window could not open. No SMS was sent.', { duration: 8000 });
    }
};
