import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import SmsLog from '../models/SmsLog.js';
import Supplier from '../models/Supplier.js';
import { generateDocumentPDF } from './documentPdfService.js';
import { getManagerSmsPreference } from '../utils/requestContext.js';
import { todayStr, toDateStr } from '../utils/localDate.js';

/**
 * Decide whether a "[Manager Copy]" SMS should be sent for the current request.
 * The user is asked in the app every time ("Also send this SMS to the manager?")
 * and the answer arrives as the X-Manager-Sms header.
 *  - answered "no"  -> never send
 *  - answered "yes" -> send
 *  - not asked (automatic/background SMS) -> keep the old behaviour (defaultSend)
 */
export const shouldSendManagerCopy = (options = {}, defaultSend = true) => {
    if (options?.skipManagerDuplicate) return false;
    const pref = getManagerSmsPreference();
    if (pref === 'no') return false;
    if (pref === 'yes') return true;
    return defaultSend;
};

/**
 * Send a copy of an SMS to the manager number saved in Settings, but only when
 * the user said "yes" for this request. Used by SMS types that never had a
 * manager copy before (GRN, project delivery, manual SMS).
 */
export const sendManagerCopyIfRequested = async (managerMsg) => {
    try {
        if (!shouldSendManagerCopy({}, false)) return;
        const Settings = mongoose.model('Settings');
        const settings = await Settings.findOne();
        if (!settings?.managerSmsPhone) return;
        const managerContact = formatSmsContact(settings.managerSmsPhone);
        const { SMS_USER_ID, SMS_API_KEY, SMS_SENDER_ID, SMS_GATEWAY_URL } = process.env;
        let status = 'sent';
        if (SMS_USER_ID && SMS_API_KEY && SMS_SENDER_ID && SMS_GATEWAY_URL && managerContact) {
            try {
                const response = await fetch(SMS_GATEWAY_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        user_id: SMS_USER_ID,
                        api_key: SMS_API_KEY,
                        sender_id: SMS_SENDER_ID,
                        contact: managerContact,
                        message: managerMsg
                    })
                });
                const data = await response.json();
                if (response.status !== 200 || !(data.success || data.status === 'success')) status = 'failed';
            } catch (err) {
                status = 'failed';
            }
        } else {
            console.log(`[SMS Gateway Simulated Manager Copy] To: ${settings.managerSmsPhone} | Msg: ${managerMsg}`);
        }
        await SmsLog.create({
            supplierName: 'Manager (Copy)',
            supplierPhone: settings.managerSmsPhone,
            message: managerMsg,
            status
        });
    } catch (err) {
        console.error('[SMS Service] Manager copy failed:', err.message);
    }
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKUPS_PDF_DIR = path.join(__dirname, '../../backups/pdfs');

export const formatSmsContact = (phone) => {
    if (!phone || phone === 'N/A') return null;
    let clean = String(phone).replace(/[^0-9]/g, ''); // keep only numbers
    if (clean.startsWith('0')) {
        clean = '94' + clean.slice(1);
    }
    if (clean.length === 9) { // e.g. 772268608
        clean = '94' + clean;
    }
    if (clean.startsWith('94') && clean.length === 11) {
        return '+' + clean;
    }
    if (clean.length < 9) {
        return null;
    }
    return '+' + clean;
};

/**
 * Send one SMS through the SMSlenz gateway and report what really happened.
 * Returns { status: 'sent' | 'failed', error: string | null }.
 * - Missing gateway settings in the server .env  -> 'failed' (nothing can go out)
 * - Bad phone number                              -> 'failed'
 * - Gateway says no / non-JSON / network error    -> 'failed' with the gateway's reason
 */
export const sendSmsViaGateway = async (phone, message) => {
    const { SMS_USER_ID, SMS_API_KEY, SMS_SENDER_ID, SMS_GATEWAY_URL } = process.env;
    const contact = formatSmsContact(phone);
    if (!contact) {
        return { status: 'failed', error: `Invalid phone number "${phone || ''}"` };
    }
    if (!message || !String(message).trim()) {
        return { status: 'failed', error: 'Empty SMS message' };
    }
    if (!(SMS_USER_ID && SMS_API_KEY && SMS_SENDER_ID && SMS_GATEWAY_URL)) {
        console.warn(`[SMS Gateway] NOT CONFIGURED - SMS not sent. To: ${contact} | Msg: ${message}`);
        return { status: 'failed', error: 'SMS gateway is not configured on the server (SMS_USER_ID / SMS_API_KEY / SMS_SENDER_ID / SMS_GATEWAY_URL missing in backend .env)' };
    }
    try {
        const response = await fetch(SMS_GATEWAY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                user_id: SMS_USER_ID,
                api_key: SMS_API_KEY,
                sender_id: SMS_SENDER_ID,
                contact,
                message: String(message)
            })
        });
        const raw = await response.text();
        let data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw.slice(0, 200) }; }
        const ok = response.ok && (data.success === true || data.status === 'success' || data.status === true);
        if (ok) {
            console.log(`[SMS Gateway] Sent to ${contact}. Campaign: ${data.data?.campaign_id || '-'} Balance: ${data.data?.sms_credit_balance ?? '-'}`);
            return { status: 'sent', error: null };
        }
        const reason = data.message || data.error || `Gateway HTTP ${response.status}`;
        console.error(`[SMS Gateway] Failed for ${contact}: ${reason}`);
        return { status: 'failed', error: String(reason) };
    } catch (err) {
        console.error(`[SMS Gateway] Request error for ${contact}:`, err.message);
        return { status: 'failed', error: `Could not reach SMS gateway: ${err.message}` };
    }
};

/**
 * Write an SmsLog row without ever throwing.
 */
const logSms = async ({ name, phone, message, status, error, grnId }) => {
    try {
        await SmsLog.create({
            supplierName: name || 'Valued Party',
            supplierPhone: phone || 'N/A',
            message: message || '(empty)',
            status,
            errorMessage: error || null,
            ...(grnId ? { grnId } : {})
        });
    } catch (err) {
        console.error('[SMS Service] Failed to save SmsLog:', err.message);
    }
};

/**
 * Manager copy for the current request, honouring the "send to manager?" answer.
 */
const sendManagerDuplicate = async (managerMsg, options = {}) => {
    try {
        if (!shouldSendManagerCopy(options)) return;
        const Settings = mongoose.model('Settings');
        const settings = await Settings.findOne();
        if (!settings?.managerSmsPhone) return;
        const result = await sendSmsViaGateway(settings.managerSmsPhone, managerMsg);
        await logSms({ name: 'Manager (Copy)', phone: settings.managerSmsPhone, message: managerMsg, ...result });
    } catch (err) {
        console.error('[SMS Service] Manager copy failed:', err.message);
    }
};

/**
 * Construct and send (simulate) a confirmation SMS to the supplier after GRN QA approval.
 * Writes a record to the database SmsLog.
 */
export const sendGrnConfirmationSms = async (grn, customMessage = null, customPhone = null) => {
    try {
        if (!grn) return;
        
        let supplierPhone = customPhone || 'N/A';
        let supplierName = grn.supplierName || 'Supplier';

        // Load the supplier to get the phone number if available
        if (!customPhone && grn.supplierId) {
            const supplier = await Supplier.findById(grn.supplierId);
            if (supplier && supplier.primaryContact) {
                supplierPhone = supplier.primaryContact.mobile || supplier.primaryContact.phone || 'N/A';
                supplierName = supplier.displayName || supplier.companyName || supplierName;
            }
        }

        const formattedDate = grn.receiptDate ? toDateStr(grn.receiptDate) : todayStr();
    
        const productsList = grn.items.map(item => {
            const qty = item.acceptedQuantity || item.receivedQuantity || 0;
            const uom = item.unitOfMeasure || 'kg';
            return `${item.productName} (${qty} ${uom})`;
        }).join(', ');

        const totalVal = grn.totalAcceptedValue || grn.totalPayableLKR || 0;
        const formattedTotal = totalVal.toLocaleString('en-LK', { minimumFractionDigits: 2 });

        const paymentTermText = (grn.balanceDueLKR === 0) ? 'Paid' : `Credit (Outstanding: Rs. ${grn.balanceDueLKR?.toLocaleString('en-LK', { minimumFractionDigits: 2 })})`;

        // Construct the SMS message
        const message = customMessage || `Dear ${supplierName}, your delivery on ${formattedDate} for ${productsList} has been accepted and QA approved. Payment status: ${paymentTermText}. Total accepted value: Rs. ${formattedTotal}. Thank you.`;

        let status = 'sent';
        let formattedContact = formatSmsContact(supplierPhone);

        // Send actual SMS if credentials are set in .env
        const { SMS_USER_ID, SMS_API_KEY, SMS_SENDER_ID, SMS_GATEWAY_URL } = process.env;

        if (SMS_USER_ID && SMS_API_KEY && SMS_SENDER_ID && SMS_GATEWAY_URL && formattedContact) {
            console.log(`[SMS Gateway] Dispatched via SMSlenz to: ${formattedContact}`);
            try {
                const response = await fetch(SMS_GATEWAY_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        user_id: SMS_USER_ID,
                        api_key: SMS_API_KEY,
                        sender_id: SMS_SENDER_ID,
                        contact: formattedContact,
                        message: message
                    })
                });

                const data = await response.json();
                if (response.status === 200 && data.success) {
                    console.log(`[SMS Gateway] Sent successfully. Campaign ID: ${data.data?.campaign_id}. Balance: ${data.data?.sms_credit_balance}`);
                } else {
                    console.error(`[SMS Gateway] Failed to send: ${data.message || response.statusText}`);
                    status = 'failed';
                }
            } catch (err) {
                console.error('[SMS Gateway] HTTP request failed:', err.message);
                status = 'failed';
            }
        } else {
            // Fallback simulated mode
            console.log(`[SMS Gateway Simulated Dispatch] To: ${supplierPhone} | Msg: ${message}`);
            if (supplierPhone === 'N/A') {
                status = 'failed';
            }
        }

        // Write log entry to database
        const log = await SmsLog.create({
            supplierName,
            supplierPhone: supplierPhone === 'N/A' ? '0770000000' : supplierPhone, // fallback phone for model validations
            message,
            grnId: grn._id,
            status
        });

        await sendManagerCopyIfRequested(`[Manager Copy] SMS to ${supplierName} (${supplierPhone}): ${message}`);

        return log;
    } catch (error) {
        console.error('[SMS Service] Failed to send/log SMS:', error.message);
        // Attempt to create a failed log
        try {
            await SmsLog.create({
                supplierName: grn?.supplierName || 'Unknown',
                supplierPhone: '0770000000',
                message: 'Failed to construct or send SMS receipt.',
                grnId: grn?._id,
                status: 'failed'
            });
        } catch (innerError) {
            console.error('[SMS Service] Failed to create error log:', innerError.message);
        }
    }
};

/**
 * Automatically send a confirmation SMS to the supplier immediately when a GRN is created/saved.
 * SMS template requested by the user:
 * Dear (Supplier Name), thank you for your supply to Authentic Lanka Exports.
 * Date: (DD/MM/YYYY)
 * Product: (Item Name)
 * Quantity: (Qty) kg
 * Rate: (Rate) LKR/kg
 * Total Amount: (Total) LKR
 * If any discrepancy, please contact with this Contact No immediately.
 */
export const sendGrnCreationSms = async (grn, customMessage = null, customPhone = null) => {
    try {
        if (!grn) return;

        let supplierPhone = customPhone || 'N/A';
        let supplierName = grn.supplierName || 'Supplier';

        // Load the supplier to get the phone number if available
        if (!customPhone && grn.supplierId) {
            const supplier = await Supplier.findById(grn.supplierId);
            if (supplier && supplier.primaryContact) {
                supplierPhone = supplier.primaryContact.mobile || supplier.primaryContact.phone || 'N/A';
                supplierName = supplier.displayName || supplier.companyName || supplierName;
            }
        }

        const dateObj = grn.receiptDate ? new Date(grn.receiptDate) : new Date();
        const day = String(dateObj.getDate()).padStart(2, '0');
        const month = String(dateObj.getMonth() + 1).padStart(2, '0');
        const year = dateObj.getFullYear();
        const formattedDate = `${day}/${month}/${year}`;

        // Get company contact number from settings
        let contactNo = '071 6666 888';
        try {
            const Settings = mongoose.model('Settings');
            const settings = await Settings.findOne();
            if (settings && settings.companyPhone) {
                contactNo = settings.companyPhone;
            }
        } catch (err) {
            console.warn('[SMS Service] Could not fetch settings for contact number:', err.message);
        }

        // Calculate total received value (creation time using receivedQuantity)
        const totalVal = grn.items.reduce((sum, item) => sum + ((item.receivedQuantity || 0) * (item.unitPrice || 0)), 0);
        const formattedTotal = totalVal.toLocaleString('en-LK', { minimumFractionDigits: 2 });

        // Build product details
        let productText = '';
        let quantityText = '';
        let rateText = '';

        if (grn.items.length === 1) {
            const item = grn.items[0];
            productText = item.productName;
            quantityText = `${item.receivedQuantity} ${item.unitOfMeasure || 'kg'}`;
            rateText = `${item.unitPrice} LKR/kg`;
        } else {
            productText = grn.items.map(item => item.productName).join(', ');
            quantityText = grn.items.map(item => `${item.receivedQuantity} ${item.unitOfMeasure || 'kg'}`).join(', ');
            rateText = grn.items.map(item => `${item.unitPrice} LKR/kg`).join(', ');
        }

        // Construct the SMS message using user's template
        const message = customMessage || `Dear ${supplierName}, thank you for your supply to Authentic Lanka Exports.\nDate: ${formattedDate}\nProduct: ${productText}\nQuantity: ${quantityText}\nRate: ${rateText}\nTotal Amount: ${formattedTotal} LKR\nIf any discrepancy, please contact with ${contactNo} immediately.`;

        let status = 'sent';
        let formattedContact = formatSmsContact(supplierPhone);

        // Send actual SMS if credentials are set in .env
        const { SMS_USER_ID, SMS_API_KEY, SMS_SENDER_ID, SMS_GATEWAY_URL } = process.env;

        if (SMS_USER_ID && SMS_API_KEY && SMS_SENDER_ID && SMS_GATEWAY_URL && formattedContact) {
            console.log(`[SMS Gateway] Dispatched Creation SMS via SMSlenz to: ${formattedContact}`);
            try {
                const response = await fetch(SMS_GATEWAY_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        user_id: SMS_USER_ID,
                        api_key: SMS_API_KEY,
                        sender_id: SMS_SENDER_ID,
                        contact: formattedContact,
                        message: message
                    })
                });

                const data = await response.json();
                if (response.status === 200 && data.success) {
                    console.log(`[SMS Gateway] Creation SMS sent successfully. Campaign ID: ${data.data?.campaign_id}`);
                } else {
                    console.error(`[SMS Gateway] Creation SMS failed to send: ${data.message || response.statusText}`);
                    status = 'failed';
                }
            } catch (err) {
                console.error('[SMS Gateway] Creation SMS HTTP request failed:', err.message);
                status = 'failed';
            }
        } else {
            // Fallback simulated mode
            console.log(`[SMS Gateway Simulated Creation SMS Dispatch] To: ${supplierPhone} | Msg: ${message}`);
            if (supplierPhone === 'N/A') {
                status = 'failed';
            }
        }

        // Write log entry to database
        const log = await SmsLog.create({
            supplierName,
            supplierPhone: supplierPhone === 'N/A' ? '0770000000' : supplierPhone,
            message,
            grnId: grn._id,
            status
        });

        await sendManagerCopyIfRequested(`[Manager Copy] SMS to ${supplierName} (${supplierPhone}): ${message}`);

        return log;
    } catch (error) {
        console.error('[SMS Service] Failed to send/log GRN Creation SMS:', error.message);
    }
};

/**
 * Share a public document link via SMS and send a duplicate copy to the manager.
 */
export const sendPublicDocumentSms = async (doc, clientPhone, documentType, hostOrigin, customMessage = null, options = {}) => {
    try {
        const token = doc.publicToken;
        const link = `${hostOrigin}/public/documents/${token}`;
        const docCode = doc.quoteNumber || doc.quotationCode || doc.invoiceNumber || doc._id.toString();
        const clientName = doc.customerName || doc.customerSnapshot?.name || doc.vehicleOwner || doc.partyName || 'Valued Customer';
        const docTypeTitle = (documentType === 'estimate' ? 'Estimate' : (documentType === 'invoice' ? 'Invoice' : 'Quotation'));

        let message = customMessage || `Dear ${clientName}, here is the link to view your GLX Industries ${docTypeTitle} (${docCode}): ${link}`;
        if (customMessage && !options.exactMessage && !customMessage.includes('/public/documents/') && !customMessage.includes(token)) {
            message = `${customMessage.trim()} ${link}`;
        }

        // Send SMS to client
        const result = await sendSmsViaGateway(clientPhone, message);
        await logSms({ name: clientName, phone: clientPhone, message, ...result });

        // Send duplicate copy to Manager (only when the user said yes / not asked)
        if (result.status === 'sent') {
            await sendManagerDuplicate(`[Manager Copy] Document link sent to ${clientPhone} (${clientName}): ${link}`, options);
        }

        return { ...result, phone: clientPhone };
    } catch (err) {
        console.error('[SMS Service] Failed to send document share SMS:', err.message);
        return { status: 'failed', error: err.message, phone: clientPhone };
    }
};

/**
 * Send payslip link via SMS to employee (without company name - short mode)
 */
export const sendPayslipSms = async (payslipData, employeePhone, hostOrigin, customMessage = null) => {
    try {
        const { payslip, payrollNumber, periodMonth, periodYear } = payslipData;
        const shareToken = payslip.payslipShareToken;
        const link = `${hostOrigin}/payslip/share/${shareToken}`;
        const employeeName = payslip.employeeName || 'Employee';
        
        const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
            'July', 'August', 'September', 'October', 'November', 'December'];
        const monthName = monthNames[(periodMonth || 1) - 1];
        
        const message = customMessage || `Dear ${employeeName}, your payslip for ${monthName} ${periodYear} (${payrollNumber}) is ready. View your salary details (without company name): ${link}`;
        
        let formattedContact = formatSmsContact(employeePhone);
        let status = 'sent';
        
        const { SMS_USER_ID, SMS_API_KEY, SMS_SENDER_ID, SMS_GATEWAY_URL } = process.env;
        
        if (SMS_USER_ID && SMS_API_KEY && SMS_SENDER_ID && SMS_GATEWAY_URL && formattedContact) {
            console.log(`[SMS Gateway] Dispatched Payslip Link SMS to: ${formattedContact}`);
            try {
                const response = await fetch(SMS_GATEWAY_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        user_id: SMS_USER_ID,
                        api_key: SMS_API_KEY,
                        sender_id: SMS_SENDER_ID,
                        contact: formattedContact,
                        message: message
                    })
                });
                const data = await response.json();
                if (response.status !== 200 || !data.success) {
                    status = 'failed';
                }
            } catch (err) {
                status = 'failed';
            }
        } else {
            console.log(`[SMS Gateway Simulated Payslip Link] To: ${employeePhone} | Msg: ${message}`);
        }
        
        // Log SMS
        await SmsLog.create({
            supplierName: employeeName,
            supplierPhone: employeePhone,
            message: message,
            status: status
        });

        // Send duplicate copy to Manager
        const Settings = mongoose.model('Settings');
        const settings = await Settings.findOne();
        if (shouldSendManagerCopy() && settings && settings.managerSmsPhone) {
            let managerContact = formatSmsContact(settings.managerSmsPhone);
            const managerMsg = `[Manager Copy] Payslip link sent to ${employeePhone} (${employeeName}): ${link}`;
            
            if (SMS_USER_ID && SMS_API_KEY && SMS_SENDER_ID && SMS_GATEWAY_URL && managerContact) {
                console.log(`[SMS Gateway] Duplicate Payslip Copy sent to Manager: ${managerContact}`);
                await fetch(SMS_GATEWAY_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        user_id: SMS_USER_ID,
                        api_key: SMS_API_KEY,
                        sender_id: SMS_SENDER_ID,
                        contact: managerContact,
                        message: managerMsg
                    })
                }).catch(err => console.error('[SMS Service] Manager copy failed:', err.message));
            } else {
                console.log(`[SMS Gateway Simulated Manager Duplicate] To: ${settings.managerSmsPhone} | Msg: ${managerMsg}`);
            }
        }
        
        return { success: status === 'sent', status };
    } catch (err) {
        console.error('[SMS Service] Failed to send payslip SMS:', err.message);
        return { success: false, status: 'failed' };
    }
};

/**
 * Send payment sheet link via SMS to employee
 */
export const sendPaymentSheetSms = async (employeeData, employeePhone, startDate, endDate, hostOrigin, customMessage = null) => {
    try {
        const { employeeName, employeeCode, totalSalary, totalAdvances, netSalary } = employeeData;
        
        const message = customMessage || `Dear ${employeeName}, your payment sheet from ${startDate} to ${endDate} is ready. Total Salary: LKR ${totalSalary}, Advances: LKR ${totalAdvances}, Net Salary: LKR ${netSalary}. Contact HR for details.`;
        
        let formattedContact = formatSmsContact(employeePhone);
        let status = 'sent';
        
        const { SMS_USER_ID, SMS_API_KEY, SMS_SENDER_ID, SMS_GATEWAY_URL } = process.env;
        
        if (SMS_USER_ID && SMS_API_KEY && SMS_SENDER_ID && SMS_GATEWAY_URL && formattedContact) {
            console.log(`[SMS Gateway] Dispatched Payment Sheet SMS to: ${formattedContact}`);
            try {
                const response = await fetch(SMS_GATEWAY_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        user_id: SMS_USER_ID,
                        api_key: SMS_API_KEY,
                        sender_id: SMS_SENDER_ID,
                        contact: formattedContact,
                        message: message
                    })
                });
                const data = await response.json();
                if (response.status !== 200 || !data.success) {
                    status = 'failed';
                }
            } catch (err) {
                status = 'failed';
            }
        } else {
            console.log(`[SMS Gateway Simulated Payment Sheet] To: ${employeePhone} | Msg: ${message}`);
        }
        
        // Log SMS
        await SmsLog.create({
            supplierName: employeeName,
            supplierPhone: employeePhone,
            message: message,
            status: status
        });

        // Send duplicate copy to Manager
        const Settings = mongoose.model('Settings');
        const settings = await Settings.findOne();
        if (shouldSendManagerCopy() && settings && settings.managerSmsPhone) {
            let managerContact = formatSmsContact(settings.managerSmsPhone);
            const managerMsg = `[Manager Copy] Payment sheet summary sent to ${employeePhone} (${employeeName}): ${message}`;
            
            if (SMS_USER_ID && SMS_API_KEY && SMS_SENDER_ID && SMS_GATEWAY_URL && managerContact) {
                console.log(`[SMS Gateway] Duplicate Payment Sheet Copy sent to Manager: ${managerContact}`);
                await fetch(SMS_GATEWAY_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        user_id: SMS_USER_ID,
                        api_key: SMS_API_KEY,
                        sender_id: SMS_SENDER_ID,
                        contact: managerContact,
                        message: managerMsg
                    })
                }).catch(err => console.error('[SMS Service] Manager copy failed:', err.message));
            } else {
                console.log(`[SMS Gateway Simulated Manager Duplicate] To: ${settings.managerSmsPhone} | Msg: ${managerMsg}`);
            }
        }
        
        return { success: status === 'sent', status };
    } catch (err) {
        console.error('[SMS Service] Failed to send payment sheet SMS:', err.message);
        return { success: false, status: 'failed' };
    }
};

/**
 * PDF Auto-backup: Generates a high-quality PDF copy and saves it to backups folder.
 */
export const backupDocumentAsPdf = async (doc, docType) => {
    try {
        await fs.ensureDir(BACKUPS_PDF_DIR);
        const docCode = doc.quotationCode || doc.invoiceNumber || doc.quoteNumber || doc._id.toString();
        const custRaw = doc.customerSnapshot?.name || doc.customerName || doc.vehicleOwner || doc.customer?.companyName || doc.customerId?.companyName || '';
        let custPart = '';
        if (custRaw && typeof custRaw === 'string') {
            const words = custRaw.replace(/[^\w\s-]/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 4).join('_');
            if (words) custPart = `_${words}`;
        }
        const filename = `${docType}_${String(docCode).replace(/[\\/:*?"<>|]/g, '_')}${custPart}.pdf`;
        const dest = path.join(BACKUPS_PDF_DIR, filename);
        
        const buffer = await generateDocumentPDF({ doc, docType });
        await fs.writeFile(dest, buffer);
        console.log(`✓ Backup PDF successfully saved: ${dest}`);
        return dest;
    } catch (err) {
        console.error('[Backup Service] Failed to create PDF backup:', err.message);
        return null;
    }
};

/**
 * Send project completion/delivery notification SMS alert to customer
 */
export const sendProjectDeliveredSms = async (project, clientPhone) => {
    try {
        if (!clientPhone) return;
        const formattedContact = formatSmsContact(clientPhone);
        if (!formattedContact) return;

        const projectName = project.name || 'Vehicle Project';
        const projectNum = project.projectNumber || '';
        const message = `Dear Customer, your vehicle manufacturing/repair project (${projectName} - ${projectNum}) at GLX Industries has been completed & is ready for delivery. Thank you for your business!`;

        const { SMS_USER_ID, SMS_API_KEY, SMS_SENDER_ID, SMS_GATEWAY_URL } = process.env;
        let status = 'sent';

        if (SMS_USER_ID && SMS_API_KEY && SMS_SENDER_ID && SMS_GATEWAY_URL) {
            try {
                const response = await fetch(SMS_GATEWAY_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        user_id: SMS_USER_ID,
                        api_key: SMS_API_KEY,
                        sender_id: SMS_SENDER_ID,
                        contact: formattedContact,
                        message: message
                    })
                });
                const data = await response.json();
                if (response.status !== 200 || !data.success) status = 'failed';
            } catch (err) {
                status = 'failed';
            }
        } else {
            console.log(`[SMS Gateway Simulated Delivery Alert] To: ${clientPhone} | Msg: ${message}`);
        }

        const SmsLog = mongoose.model('SmsLog');
        await SmsLog.create({
            supplierName: project.customerName || 'Project Client',
            supplierPhone: clientPhone,
            message,
            status
        });

        await sendManagerCopyIfRequested(`[Manager Copy] SMS to ${project.customerName || 'customer'} (${clientPhone}): ${message}`);
    } catch (err) {
        console.error('[SMS Service] Failed to send project delivery SMS:', err.message);
    }
};

/**
 * Dispatch SMS helper with gateway call, database logging, and manager duplicate copy.
 * Returns { status, error, phone }.
 */
export const dispatchSmsNotification = async ({ contactPhone, recipientName, message, options = {} }) => {
    const result = await sendSmsViaGateway(contactPhone, message);
    await logSms({ name: recipientName, phone: contactPhone, message, ...result });
    if (result.status === 'sent') {
        await sendManagerDuplicate(`[Manager Copy] Alert sent to ${contactPhone || 'client'} (${recipientName}): ${message}`, options);
    }
    return { ...result, phone: contactPhone };
};

/**
 * Automatically send invoice notification SMS to customer when invoice is created or converted
 */
export const sendInvoiceCreationSms = async (invoice, hostOrigin = '') => {
    try {
        if (!invoice) return;
        let clientPhone = invoice.customerSnapshot?.phone || invoice.customerSnapshot?.mobile || invoice.customerPhone || invoice.contactNumber;
        let clientName = invoice.customerSnapshot?.name || invoice.customerName || invoice.vehicleOwner || 'Valued Customer';

        if (!clientPhone && invoice.customerId) {
            const Customer = mongoose.model('Customer');
            const cust = await Customer.findById(invoice.customerId);
            if (cust) {
                clientPhone = cust.primaryContact?.mobile || cust.primaryContact?.phone;
                clientName = cust.displayName || cust.companyName || clientName;
            }
        }

        if (!clientPhone) {
            console.log('[SMS Service] No phone number available for invoice SMS:', invoice.invoiceNumber);
            return;
        }

        const origin = hostOrigin || process.env.FRONTEND_URL || 'http://localhost:5173';
        const link = invoice.publicToken ? `${origin}/public/documents/${invoice.publicToken}` : '';
        const total = (invoice.total || invoice.grandTotal || 0).toLocaleString('en-LK', { minimumFractionDigits: 2 });
        const dueDate = invoice.dueDate ? new Date(invoice.dueDate).toLocaleDateString('en-GB') : 'Immediate';

        const message = `Dear ${clientName}, your Invoice (${invoice.invoiceNumber}) for Rs. ${total} has been generated. Due Date: ${dueDate}.${link ? ' View invoice: ' + link : ''} Thank you for choosing GLX Industries!`;

        await dispatchSmsNotification({
            contactPhone: clientPhone,
            recipientName: clientName,
            message
        });
    } catch (error) {
        console.error('[SMS Service] Failed in sendInvoiceCreationSms:', error.message);
    }
};

/**
 * Work out who a payment SMS goes to and what it says. Sends nothing.
 * kind: 'received' (receipt with link) or 'cancelled' (receipt no longer valid, no link).
 */
export const buildPaymentSms = async (payment, hostOrigin = '', kind = 'received') => {
    let clientPhone = payment.customerPhone || payment.contactNumber || '';
    let clientName = payment.partyName || '';
    // SMS goes to the customer's own phone. WhatsApp is only used when no other number exists.
    let whatsappFallback = '';

    // 1. Resolve phone and name from customerId if needed
    if (payment.customerId) {
        if (typeof payment.customerId === 'object' && payment.customerId !== null) {
            if (!clientPhone) {
                clientPhone = payment.customerId.primaryContact?.mobile ||
                              payment.customerId.primaryContact?.phone ||
                              payment.customerId.phone || '';
            }
            whatsappFallback = whatsappFallback || payment.customerId.whatsappNumber || '';
            if (!clientName || clientName === 'Valued Customer') {
                clientName = payment.customerId.displayName || payment.customerId.companyName || clientName;
            }
        } else {
            const Customer = mongoose.model('Customer');
            const cust = await Customer.findById(payment.customerId).lean();
            if (cust) {
                if (!clientPhone) {
                    clientPhone = cust.primaryContact?.mobile ||
                                  cust.primaryContact?.phone ||
                                  cust.phone ||
                                  (cust.contacts && cust.contacts[0]?.mobile) ||
                                  (cust.contacts && cust.contacts[0]?.phone) || '';
                }
                whatsappFallback = whatsappFallback || cust.whatsappNumber || '';
                if (!clientName || clientName === 'Valued Customer') {
                    clientName = cust.displayName || cust.companyName || clientName;
                }
            }
        }
    }

    // 2. Resolve from allocations (Quotation / Estimate / Invoice)
    let isAdvancePayment = false;
    let docRefString = '';

    if (payment.allocations && payment.allocations.length > 0) {
        for (const alloc of payment.allocations) {
            if (alloc.documentNumber) {
                docRefString = (docRefString ? docRefString + ', ' : '') + alloc.documentNumber;
            }
            if (alloc.documentType === 'quotation' || alloc.documentType === 'estimate') {
                isAdvancePayment = true;
                const Quotation = mongoose.model('Quotation');
                const quote = await Quotation.findById(alloc.documentId).lean();
                if (quote) {
                    if (!clientPhone) {
                        clientPhone = quote.customerPhone || quote.contactPerson?.mobile || quote.contactPerson?.phone || '';
                    }
                    whatsappFallback = whatsappFallback || quote.whatsappNum || '';
                    if (!clientPhone && quote.customerId) {
                        const Customer = mongoose.model('Customer');
                        const cust = await Customer.findById(quote.customerId).lean();
                        if (cust) {
                            clientPhone = cust.primaryContact?.mobile || cust.primaryContact?.phone || cust.phone || '';
                            whatsappFallback = whatsappFallback || cust.whatsappNumber || '';
                        }
                    }
                    if (!clientName || clientName === 'Valued Customer') {
                        clientName = quote.vehicleOwner || quote.customerName || clientName;
                    }
                }
            } else if (alloc.documentType === 'invoice') {
                const Invoice = mongoose.model('Invoice');
                const inv = await Invoice.findById(alloc.documentId).lean();
                if (inv) {
                    if (!clientPhone) {
                        const isP = (v) => v && typeof v === 'string' && /^[0-9+() -]{7,15}$/.test(v.trim());
                        clientPhone = (isP(inv.customerPhone) && inv.customerPhone.trim()) ||
                                      (isP(inv.customerSnapshot?.mobile) && inv.customerSnapshot.mobile.trim()) ||
                                      (isP(inv.customerSnapshot?.phone) && inv.customerSnapshot.phone.trim()) ||
                                      (isP(inv.customerSnapshot?.contactName) && inv.customerSnapshot.contactName.trim()) || '';
                        whatsappFallback = whatsappFallback ||
                                      (isP(inv.whatsappNum) && inv.whatsappNum.trim()) ||
                                      (isP(inv.customerSnapshot?.whatsappNum) && inv.customerSnapshot.whatsappNum.trim()) || '';
                    }
                    if (!clientPhone && inv.customerId) {
                        const Customer = mongoose.model('Customer');
                        const cust = await Customer.findById(inv.customerId).lean();
                        if (cust) {
                            clientPhone = cust.primaryContact?.mobile || cust.primaryContact?.phone || cust.phone || '';
                            whatsappFallback = whatsappFallback || cust.whatsappNumber || '';
                        }
                    }
                    if (!clientName || clientName === 'Valued Customer') {
                        clientName = inv.vehicleOwner || inv.customerSnapshot?.name || clientName;
                    }
                    if (inv.balanceDue > 0 && Number(alloc.amount) < inv.grandTotal) {
                        isAdvancePayment = false;
                    }
                }
            }
        }
    }

    if (!clientPhone && whatsappFallback) {
        clientPhone = whatsappFallback;
    }

    if (clientPhone && !payment.customerPhone && payment._id) {
        payment.customerPhone = clientPhone;
        try {
            const Payment = mongoose.model('Payment');
            await Payment.updateOne({ _id: payment._id }, { $set: { customerPhone: clientPhone } });
        } catch (pUpdateErr) {
            // silent
        }
    }

    if (!clientName) clientName = 'Valued Customer';

    // Check if notes indicate advance
    if (payment.notes && /advance/i.test(payment.notes)) {
        isAdvancePayment = true;
    }

    // Clean hostOrigin & handle comma-separated FRONTEND_URL in .env
    let origin = hostOrigin || '';
    if (!origin || origin.includes('localhost:5000') || origin.includes(':5000')) {
        origin = process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',')[0].trim() : 'https://manage.glxgroup.lk';
    }
    if (origin.includes(',')) {
        origin = origin.split(',')[0].trim();
    }
    origin = origin.replace(/\/+$/, '');

    const link = payment.publicToken ? `${origin}/public/documents/${payment.publicToken}` : '';
    const amount = Number(payment.amount || 0).toLocaleString('en-LK', { minimumFractionDigits: 2 });

    let methodText = 'Cash';
    if (payment.method === 'cheque') {
        const chqDate = payment.chequeDate ? ` dt ${new Date(payment.chequeDate).toLocaleDateString('en-GB')}` : '';
        methodText = `Cheque (#${payment.chequeNumber || 'N/A'}${chqDate})`;
    } else if (payment.method === 'bank_transfer') {
        const refText = payment.transactionReference ? ` (Ref: ${payment.transactionReference})` : '';
        methodText = `Bank Transfer${refText}`;
    } else if (payment.method === 'card') {
        methodText = 'Card';
    } else if (payment.method === 'online') {
        methodText = 'Online';
    }

    const allocText = docRefString ? ` for ${docRefString}` : '';
    const paymentTypeLabel = isAdvancePayment ? 'Advance Payment' : 'Payment';

    if (kind === 'cancelled') {
        return {
            phone: clientPhone,
            name: clientName,
            message: `Dear ${clientName}, ${paymentTypeLabel} of Rs. ${amount}${allocText} (Receipt: ${payment.paymentNumber || 'N/A'}) has been CANCELLED. This receipt is no longer valid. - GLX Industries`
        };
    }

    // Compact, clean professional SMS message
    const message = `Dear ${clientName}, ${paymentTypeLabel} of Rs. ${amount} received via ${methodText}${allocText}. Receipt: ${payment.paymentNumber || 'N/A'}.${link ? ' View receipt: ' + link : ''} Thank you!`;

    return { phone: clientPhone, name: clientName, message };
};

/**
 * Send the payment receipt SMS to the customer with the public view link
 */
export const sendPaymentReceiptSms = async (payment, hostOrigin = '') => {
    try {
        if (!payment) return { status: 'failed', error: 'No payment' };
        const { phone, name, message } = await buildPaymentSms(payment, hostOrigin);
        if (!phone) {
            console.warn('[SMS Service] No phone number available for payment receipt SMS:', payment.paymentNumber || payment._id);
            return { status: 'failed', error: 'No customer phone number found for this receipt', phone: null };
        }
        return await dispatchSmsNotification({ contactPhone: phone, recipientName: name, message });
    } catch (error) {
        console.error('[SMS Service] Failed in sendPaymentReceiptSms:', error.message);
        return { status: 'failed', error: error.message };
    }
};

/**
 * Automatically send SMS to customer when an invoice, quotation, or estimate is edited/updated
 */
export const sendDocumentUpdateSms = async (doc, documentType = 'quotation', hostOrigin = '') => {
    try {
        if (!doc) return;

        // Ensure publicToken exists
        if (!doc.publicToken) {
            doc.publicToken = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
            try {
                if (typeof doc.save === 'function') {
                    await doc.save();
                } else {
                    const isInv = documentType === 'invoice' || !!doc.invoiceNumber;
                    const Model = isInv ? mongoose.model('Invoice') : mongoose.model('Quotation');
                    await Model.updateOne({ _id: doc._id }, { $set: { publicToken: doc.publicToken } });
                }
            } catch (saveErr) {
                console.warn('[SMS Service] Could not persist generated publicToken on update:', saveErr.message);
            }
        }

        // Determine client phone & name
        let clientPhone = doc.customerPhone || doc.customerSnapshot?.mobile || doc.customerSnapshot?.phone || doc.contactNumber;
        let clientName = doc.customerSnapshot?.name || doc.customerName || doc.vehicleOwner || 'Valued Customer';

        if (!clientPhone && doc.customerId) {
            try {
                const Customer = mongoose.model('Customer');
                const cust = await Customer.findById(doc.customerId);
                if (cust) {
                    clientPhone = cust.primaryContact?.mobile || cust.primaryContact?.phone;
                    clientName = cust.displayName || cust.companyName || clientName;
                }
            } catch (custErr) {
                console.warn('[SMS Service] Could not fetch customer details:', custErr.message);
            }
        }

        if (!clientPhone) clientPhone = doc.whatsappNum || doc.customerSnapshot?.whatsappNum;

        if (!clientPhone) {
            console.log('[SMS Service] No phone number available for document update SMS:', doc.invoiceNumber || doc.quoteNumber || doc.quotationCode || doc._id);
            return;
        }

        const origin = hostOrigin || (process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',')[0].trim() : 'http://localhost:5173');
        const link = doc.publicToken ? `${origin}/public/documents/${doc.publicToken}` : '';

        const isInvoice = documentType === 'invoice' || !!doc.invoiceNumber;
        const isEstimate = (documentType === 'estimate' || doc.documentType === 'estimate') && !isInvoice;
        const docTypeTitle = isInvoice ? 'Invoice' : (isEstimate ? 'Estimate' : 'Quotation');
        const docCode = doc.invoiceNumber || doc.quoteNumber || doc.quotationCode || 'document';

        let message = '';
        if (isInvoice) {
            const total = (doc.total || doc.grandTotal || 0).toLocaleString('en-LK', { minimumFractionDigits: 2 });
            message = `Dear ${clientName}, your Invoice (${docCode}) has been updated. Total: Rs. ${total}.${link ? ' View updated invoice: ' + link : ''} - GLX Industries`;
        } else {
            const grandTotal = (doc.grandTotal || 0).toLocaleString('en-LK', { minimumFractionDigits: 2 });
            message = `Dear ${clientName}, your ${docTypeTitle} (${docCode}) has been updated. Total: Rs. ${grandTotal}.${link ? ' View updated ' + docTypeTitle.toLowerCase() + ': ' + link : ''} - GLX Industries`;
        }

        await dispatchSmsNotification({
            contactPhone: clientPhone,
            recipientName: clientName,
            message
        });
    } catch (error) {
        console.error('[SMS Service] Failed in sendDocumentUpdateSms:', error.message);
    }
};
