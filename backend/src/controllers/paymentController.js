import asyncHandler from 'express-async-handler';
import mongoose from 'mongoose';
import Payment from '../models/Payment.js';
import Invoice from '../models/Invoice.js';
import Bill from '../models/Bill.js';
import Customer from '../models/Customer.js';
import BankAccount from '../models/BankAccount.js';
import { broadcast } from '../services/socketService.js';
import { updateCustomerBalance } from './invoiceController.js';
import { enrichPaymentWithDocumentDetails } from '../utils/paymentEnrichment.js';
import { buildDocumentLedger } from '../utils/documentLedger.js';
import { buildDocumentFileName, getDocumentPartyName, pdfContentDisposition } from '../utils/pdfFileName.js';
import { createAuditLog } from '../utils/auditLogger.js';

/**
 * POST /api/payments
 * Record a payment (received from customer or paid to supplier)
 */
export const createPayment = asyncHandler(async (req, res) => {
    const { direction, customerId, supplierId, bankAccountId, amount, allocations = [], method, chequeStatus, ...rest } = req.body;

    const hasQuotationAlloc = allocations.some(a => a.documentType === 'quotation' || a.documentType === 'estimate');

    if (direction === 'received' && !customerId && !req.body.partyName && !hasQuotationAlloc) {
        res.status(400); throw new Error('customerId or customer name required for received payments');
    }
    if (direction === 'paid' && !supplierId && !req.body.partyName) {
        res.status(400); throw new Error('supplierId required for paid payments');
    }

    let payment;
    const isChequePending = method === 'cheque' && chequeStatus !== 'cleared';

    try {
        let partyName = req.body.partyName || '';
        let customerPhone = req.body.customerPhone || rest.customerPhone || '';
        // SMS goes to the customer's own phone. WhatsApp is only used when no other number exists.
        let whatsappFallback = '';
        let vehicleNo = req.body.vehicleNo || rest.vehicleNo || '';

        // Validate & adjust allocations
        for (const alloc of allocations) {
            if (alloc.documentType === 'invoice') {
                const inv = await Invoice.findById(alloc.documentId);
                if (!inv) throw new Error(`Invoice ${alloc.documentId} not found`);
                if (alloc.amount > (inv.balanceDue + 0.01)) {
                    throw new Error(`Cannot allocate ${alloc.amount} to invoice ${inv.invoiceNumber}, balance is ${inv.balanceDue}`);
                }
                alloc.documentNumber = inv.invoiceNumber;
                if (!vehicleNo && inv.vehicleNo) vehicleNo = inv.vehicleNo;
                if (!partyName && (inv.vehicleOwner || inv.customerSnapshot?.name)) {
                    partyName = inv.vehicleOwner || inv.customerSnapshot?.name;
                }
                if (!customerId && inv.customerId) {
                    customerId = inv.customerId;
                }
                if (!customerPhone) {
                    const isP = (v) => v && typeof v === 'string' && /^[0-9+() -]{7,15}$/.test(v.trim());
                    customerPhone = (isP(inv.customerPhone) && inv.customerPhone.trim()) ||
                                    (isP(inv.customerSnapshot?.mobile) && inv.customerSnapshot.mobile.trim()) ||
                                    (isP(inv.customerSnapshot?.phone) && inv.customerSnapshot.phone.trim()) ||
                                    (isP(inv.customerSnapshot?.contactName) && inv.customerSnapshot.contactName.trim()) || '';
                    whatsappFallback = whatsappFallback ||
                                    (isP(inv.whatsappNum) && inv.whatsappNum.trim()) ||
                                    (isP(inv.customerSnapshot?.whatsappNum) && inv.customerSnapshot.whatsappNum.trim()) || '';
                }
            } else if (alloc.documentType === 'bill') {
                const bill = await Bill.findById(alloc.documentId);
                if (!bill) throw new Error(`Bill ${alloc.documentId} not found`);
                if (alloc.amount > (bill.balanceDue + 0.01)) {
                    throw new Error(`Cannot allocate ${alloc.amount} to bill ${bill.billNumber}, balance is ${bill.balanceDue}`);
                }
                alloc.documentNumber = bill.billNumber;
            } else if (alloc.documentType === 'quotation' || alloc.documentType === 'estimate') {
                const Quotation = (await import('../models/Quotation.js')).default;
                const quote = await Quotation.findById(alloc.documentId);
                if (!quote) throw new Error(`Quotation/Estimate ${alloc.documentId} not found`);
                const currentBalance = quote.balanceAmount !== undefined ? Number(quote.balanceAmount) : Math.max(0, Number(quote.grandTotal || 0) - Number(quote.advanceAmount || 0));
                if (alloc.amount > currentBalance + 0.01) {
                    throw new Error(`Cannot allocate ${alloc.amount} to ${quote.quoteNumber || 'document'}, balance is ${currentBalance}`);
                }
                alloc.documentNumber = quote.quoteNumber || quote.quotationCode;
                if (!vehicleNo && quote.vehicleNo) vehicleNo = quote.vehicleNo;
                if (!partyName) {
                    partyName = quote.vehicleOwner || quote.customerName || 'Valued Customer';
                }
                if (!customerPhone) {
                    customerPhone = quote.customerPhone || quote.contactPerson?.mobile || quote.contactPerson?.phone || '';
                    whatsappFallback = whatsappFallback || quote.whatsappNum || '';
                }
            }
        }

        // Get party name and phone from Customer master if still missing
        if (direction === 'received') {
            if (customerId) {
                const Customer = (await import('../models/Customer.js')).default;
                const c = await Customer.findById(customerId).lean();
                if (c?.displayName && (!partyName || partyName === 'Valued Customer')) {
                    partyName = c.displayName;
                }
                if (!customerPhone && c) {
                    customerPhone = c.primaryContact?.mobile || c.primaryContact?.phone || c.phone || (c.contacts && c.contacts[0]?.mobile) || (c.contacts && c.contacts[0]?.phone) || '';
                    whatsappFallback = whatsappFallback || c.whatsappNumber || '';
                }
            }
            if (!customerPhone && whatsappFallback) {
                customerPhone = whatsappFallback;
            }
            if (!partyName) partyName = 'Valued Customer';
        } else {
            if (supplierId) {
                const Supplier = (await import('../models/Supplier.js')).default;
                const s = await Supplier.findById(supplierId);
                if (s?.displayName) partyName = s.displayName;
            }
        }

        // Update bank account balance if bankAccountId is provided and not a pending cheque
        if (bankAccountId && !isChequePending) {
            const bankAccount = await BankAccount.findById(bankAccountId);
            if (!bankAccount) throw new Error('Company bank account not found');
            
            const payAmount = Number(amount || 0);
            if (direction === 'received') {
                bankAccount.balance = +(bankAccount.balance + payAmount).toFixed(2);
            } else if (direction === 'paid') {
                bankAccount.balance = +(bankAccount.balance - payAmount).toFixed(2);
            }
            await bankAccount.save();
        }

        payment = new Payment({
            direction,
            customerId: direction === 'received' ? customerId : undefined,
            supplierId: direction === 'paid' ? supplierId : undefined,
            bankAccountId,
            amount,
            method,
            chequeStatus: method === 'cheque' ? (chequeStatus || 'pending') : undefined,
            partyName,
            customerPhone,
            vehicleNo,
            allocations,
            receivedBy: req.user._id,
            createdBy: req.user._id,
            ...rest,
        });

        await payment.save();

        // Apply allocations to invoices/bills/quotations
        for (const alloc of allocations) {
            if (alloc.documentType === 'invoice') {
                const inv = await Invoice.findById(alloc.documentId);
                if (inv) {
                    inv.amountPaid = +(Number(inv.amountPaid || 0) + Number(alloc.amount)).toFixed(2);
                    inv.lastPaymentDate = payment.paymentDate;
                    await inv.save();

                    // Synchronize with source Quotation / Estimate if this invoice originated from one
                    try {
                        const Quotation = (await import('../models/Quotation.js')).default;
                        let quote = null;
                        if (inv.sourceDocumentId && (inv.sourceDocumentType === 'quotation' || inv.sourceDocumentType === 'estimate')) {
                            quote = await Quotation.findById(inv.sourceDocumentId);
                        }
                        if (!quote) {
                            quote = await Quotation.findOne({ convertedInvoiceId: inv._id });
                        }
                        if (!quote && inv.sourceDocumentCode) {
                            quote = await Quotation.findOne({ quoteNumber: inv.sourceDocumentCode });
                        }
                        if (!quote && inv.projectId) {
                            quote = await Quotation.findOne({ convertedProjectId: inv.projectId });
                        }

                        if (quote) {
                            quote.advanceAmount = Number(inv.amountPaid || 0);
                            quote.balanceAmount = Math.max(0, +(Number(quote.grandTotal || inv.grandTotal || 0) - Number(inv.amountPaid || 0)).toFixed(2));
                            await quote.save();
                        }
                    } catch (syncErr) {
                        console.error('[Quotation-Invoice Sync Error]:', syncErr.message);
                    }
                }
            } else if (alloc.documentType === 'bill') {
                const bill = await Bill.findById(alloc.documentId);
                if (bill) {
                    bill.amountPaid = +(Number(bill.amountPaid || 0) + Number(alloc.amount)).toFixed(2);
                    bill.lastPaymentDate = payment.paymentDate;
                    await bill.save();
                }
            } else if (alloc.documentType === 'quotation' || alloc.documentType === 'estimate') {
                const Quotation = (await import('../models/Quotation.js')).default;
                const quote = await Quotation.findById(alloc.documentId);
                if (quote) {
                    const newAdvance = +(Number(quote.advanceAmount || 0) + Number(alloc.amount)).toFixed(2);
                    quote.advanceAmount = newAdvance;
                    quote.balanceAmount = Math.max(0, +(Number(quote.grandTotal || 0) - newAdvance).toFixed(2));
                    await quote.save();

                    // Synchronize with converted invoice if one exists
                    if (quote.convertedInvoiceId) {
                        try {
                            const inv = await Invoice.findById(quote.convertedInvoiceId);
                            if (inv) {
                                inv.amountPaid = newAdvance;
                                inv.balanceDue = Math.max(0, +(Number(inv.grandTotal || 0) - newAdvance).toFixed(2));
                                if (inv.balanceDue === 0 && inv.grandTotal > 0) {
                                    inv.paymentStatus = 'paid';
                                    inv.fullyPaidAt = new Date();
                                } else if (inv.amountPaid > 0) {
                                    inv.paymentStatus = 'partially_paid';
                                }
                                inv.lastPaymentDate = payment.paymentDate;
                                await inv.save();
                            }
                        } catch (invSyncErr) {
                            console.error('[Invoice-Quotation Sync Error]:', invSyncErr.message);
                        }
                    }
                }
            }
        }

        // Update customer balance if received and customer exists
        if (direction === 'received' && customerId) {
            await updateCustomerBalance(customerId);
        }
        try {
            broadcast('financial_update', {
                message: 'Financial accounts updated via new payment log',
            });
        } catch (_) {}

        // Broadcast bank account balance change after successful save
        if (bankAccountId && !isChequePending) {
            const updatedAccount = await BankAccount.findById(bankAccountId);
            if (updatedAccount) {
                broadcast('bank_balance_update', { 
                    bankAccountId, 
                    balance: updatedAccount.balance 
                });
            }
        }

        const populated = await Payment.findById(payment._id)
            .populate('customerId', 'displayName customerCode primaryContact billingAddress')
            .populate('supplierId', 'displayName supplierCode primaryContact address')
            .populate('bankAccountId', 'bankName accountNumber accountName')
            .populate('receivedBy', 'firstName lastName fullName signature')
            .populate('createdBy', 'firstName lastName fullName signature');

        // Receipt SMS goes to the customer only when the user said yes (sendSms: true), never by default
        const shouldSendSms = req.body.sendSms === true || req.body.sendSms === 'true';
        let smsResult = null;
        if (direction === 'received' && shouldSendSms) {
            let hostOrigin = req.get('origin') || `${req.protocol}://${req.get('host')}`;
            if (!hostOrigin || hostOrigin.includes('localhost:5000') || hostOrigin.includes(':5000')) {
                hostOrigin = process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',')[0].trim() : 'https://manage.glxgroup.lk';
            }
            if (hostOrigin.includes(',')) hostOrigin = hostOrigin.split(',')[0].trim();

            // Wait for the gateway so the user is told whether the SMS really went out
            try {
                const { sendPaymentReceiptSms } = await import('../services/smsService.js');
                smsResult = await sendPaymentReceiptSms(populated || payment, hostOrigin);
            } catch (err) {
                console.error('[Payment Receipt SMS Trigger Error]:', err.message);
                smsResult = { status: 'failed', error: err.message };
            }
        }

        res.status(201).json({ success: true, data: populated, sms: smsResult });
    } catch (err) {
        res.status(400);
        throw new Error(err.message || 'Failed to create payment');
    }
});

/**
 * PUT /api/payments/:id/clear
 * Clear a pending cheque payment, adjusting the linked bank account balance.
 */
export const clearPaymentCheque = asyncHandler(async (req, res) => {
    const payment = await Payment.findById(req.params.id);
    if (!payment) {
        res.status(404);
        throw new Error('Payment not found');
    }
    if (payment.method !== 'cheque') {
        res.status(400);
        throw new Error('Only cheque payments can be cleared');
    }
    if (payment.chequeStatus === 'cleared') {
        res.status(400);
        throw new Error('Cheque is already cleared');
    }

    // Cheque vouchers take the money out of the bank when they are issued (no cheque status is stored),
    // so clearing them must not take it out a second time.
    const alreadyDeducted = payment.direction === 'paid' && !payment.chequeStatus;

    try {
        payment.chequeStatus = 'cleared';
        await payment.save();

        if (payment.bankAccountId && !alreadyDeducted) {
            const bankAccount = await BankAccount.findById(payment.bankAccountId);
            if (!bankAccount) throw new Error('Associated company bank account not found');

            const payAmount = Number(payment.amount || 0);
            if (payment.direction === 'received') {
                bankAccount.balance = +(bankAccount.balance + payAmount).toFixed(2);
            } else if (payment.direction === 'paid') {
                bankAccount.balance = +(bankAccount.balance - payAmount).toFixed(2);
            }
            await bankAccount.save();
        }

        // Broadcast bank balance update
        if (payment.bankAccountId) {
            const updatedAccount = await BankAccount.findById(payment.bankAccountId);
            if (updatedAccount) {
                broadcast('bank_balance_update', {
                    bankAccountId: payment.bankAccountId,
                    balance: updatedAccount.balance,
                });
            }
        }

        // Broadcast cheque clearance event
        try {
            broadcast('cheque_cleared', {
                paymentId: payment._id,
                paymentNumber: payment.paymentNumber,
                amount: payment.amount,
                chequeNumber: payment.chequeNumber,
            });
            broadcast('financial_update', {
                message: 'Financial accounts updated via cheque clearance',
            });
        } catch (_) {}

        const populated = await Payment.findById(payment._id)
            .populate('customerId', 'displayName customerCode')
            .populate('supplierId', 'displayName supplierCode')
            .populate('bankAccountId', 'bankName accountNumber accountName');

        res.json({ success: true, message: 'Cheque cleared successfully', data: populated });
    } catch (err) {
        res.status(400);
        throw new Error(err.message || 'Failed to clear cheque');
    }
});

/**
 * PUT /api/payments/:id/status
 * Update the chequeStatus of a payment, adjusting bank account balance based on status transition.
 */
export const updatePaymentChequeStatus = asyncHandler(async (req, res) => {
    const { chequeStatus } = req.body;
    if (!['pending', 'cleared', 'bounced'].includes(chequeStatus)) {
        res.status(400);
        throw new Error('Invalid cheque status');
    }

    const payment = await Payment.findById(req.params.id);
    if (!payment) {
        res.status(404);
        throw new Error('Payment not found');
    }
    if (payment.method !== 'cheque') {
        res.status(400);
        throw new Error('Only cheque payments can have their status updated');
    }

    // Cheque vouchers without a status already took the money out of the bank: treat them as cleared
    const oldStatus = payment.chequeStatus || (payment.direction === 'paid' ? 'cleared' : 'pending');
    const newStatus = chequeStatus;

    if (oldStatus === newStatus) {
        return res.json({ success: true, message: 'Status is already set to ' + newStatus, data: payment });
    }

    try {
        payment.chequeStatus = newStatus;
        await payment.save();

        if (payment.bankAccountId) {
            const bankAccount = await BankAccount.findById(payment.bankAccountId);
            if (!bankAccount) throw new Error('Associated company bank account not found');

            const payAmount = Number(payment.amount || 0);

            // If transitioning from cleared -> non-cleared, reverse the bank balance adjustment
            if (oldStatus === 'cleared' && newStatus !== 'cleared') {
                if (payment.direction === 'received') {
                    bankAccount.balance = +(bankAccount.balance - payAmount).toFixed(2);
                } else if (payment.direction === 'paid') {
                    bankAccount.balance = +(bankAccount.balance + payAmount).toFixed(2);
                }
                await bankAccount.save();
            }
            // If transitioning from non-cleared -> cleared, apply the bank balance adjustment
            else if (oldStatus !== 'cleared' && newStatus === 'cleared') {
                if (payment.direction === 'received') {
                    bankAccount.balance = +(bankAccount.balance + payAmount).toFixed(2);
                } else if (payment.direction === 'paid') {
                    bankAccount.balance = +(bankAccount.balance - payAmount).toFixed(2);
                }
                await bankAccount.save();
            }
        }

        // Broadcast bank balance update if bankAccountId was adjusted
        if (payment.bankAccountId && (oldStatus === 'cleared' || newStatus === 'cleared')) {
            const updatedAccount = await BankAccount.findById(payment.bankAccountId);
            if (updatedAccount) {
                broadcast('bank_balance_update', {
                    bankAccountId: payment.bankAccountId,
                    balance: updatedAccount.balance,
                });
            }
        }

        // Broadcast cheque status update event
        try {
            broadcast('cheque_cleared', {
                paymentId: payment._id,
                paymentNumber: payment.paymentNumber,
                amount: payment.amount,
                chequeNumber: payment.chequeNumber,
                status: newStatus,
            });
            broadcast('financial_update', {
                message: `Financial accounts updated via cheque status change to ${newStatus}`,
            });
        } catch (_) {}

        const populated = await Payment.findById(payment._id)
            .populate('customerId', 'displayName customerCode')
            .populate('supplierId', 'displayName supplierCode')
            .populate('bankAccountId', 'bankName accountNumber accountName');

        res.json({ success: true, message: `Cheque status updated to ${newStatus} successfully`, data: populated });
    } catch (err) {
        res.status(400);
        throw new Error(err.message || 'Failed to update cheque status');
    }
});


export const getPayments = asyncHandler(async (req, res) => {
    const {
        direction, voucherType, customerId, supplierId, method, status,
        startDate, endDate, search,
        page = 1, limit = 50,
    } = req.query;

    const { documentId } = req.query;

    const filter = {};
    if (direction) filter.direction = direction;
    if (voucherType) filter.voucherType = voucherType;
    if (customerId) filter.customerId = customerId;
    if (documentId) {
        filter['allocations.documentId'] = documentId;
    }
    if (supplierId) filter.supplierId = supplierId;
    if (method) filter.method = method;
    if (status) filter.status = status;
    if (startDate || endDate) {
        filter.paymentDate = {};
        if (startDate) filter.paymentDate.$gte = new Date(startDate);
        if (endDate) filter.paymentDate.$lte = new Date(endDate);
    }
    if (search) {
        const searchRegex = new RegExp(search, 'i');
        filter.$or = [
            { paymentNumber: searchRegex },
            { partyName: searchRegex },
            { notes: searchRegex },
            { hireNoteNumber: searchRegex },
            { vehicleNo: searchRegex },
            { 'allocations.documentNumber': searchRegex },
        ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [payments, total] = await Promise.all([
        Payment.find(filter)
            .populate('customerId', 'displayName customerCode companyName')
            .populate('supplierId', 'displayName supplierCode companyName')
            .populate('employeeId', 'firstName lastName employeeCode')
            .populate('receivedBy', 'firstName lastName')
            .populate('createdBy', 'firstName lastName')
            .sort({ paymentDate: -1, createdAt: -1 }).skip(skip).limit(Number(limit)),
        Payment.countDocuments(filter),
    ]);

    res.json({
        success: true,
        count: payments.length, total,
        page: Number(page), totalPages: Math.ceil(total / Number(limit)),
        data: payments,
    });
});

export const getPaymentById = asyncHandler(async (req, res) => {
    const payment = await Payment.findById(req.params.id)
        .populate('customerId', 'displayName customerCode companyName billingAddress primaryContact')
        .populate('supplierId', 'displayName supplierCode companyName')
        .populate('employeeId', 'firstName lastName employeeCode')
        .populate('receivedBy', 'firstName lastName signature jobTitle')
        .populate('createdBy', 'firstName lastName signature jobTitle')
        .populate('bankAccountId', 'bankName accountNumber accountName branch')
        .lean();
    if (!payment) { res.status(404); throw new Error('Payment or Voucher not found'); }

    // Enrich allocations with linked invoice/quotation totals & remaining balance due
    await enrichPaymentWithDocumentDetails(payment);

    res.json({ success: true, data: payment });
});

/**
 * POST /api/payments/voucher
 * Issue a Voucher (Cash OUT / Payment Out)
 * Reason Types:
 * 1. customer_advance_refund (Customer Advance Refund)
 * 2. supplier_payment (Supplier Payment)
 * 3. transport_hire (Transport & Hire Expense)
 * 4. operational_expense (Petty Cash / Daily Yard Expenses)
 * 5. labor_advance / salary_advance (Labor / Employee Salary Advance)
 */
export const createVoucher = asyncHandler(async (req, res) => {
    const {
        voucherType,
        customerId,
        supplierId,
        employeeId,
        partyName,
        bankAccountId,
        amount,
        method = 'cash',
        chequeNumber,
        chequeDate,
        bankName,
        transactionReference,
        hireNoteNumber,
        vehicleNo,
        transportDriver,
        notes,
        signatureNote,
        allocations = [],
    } = req.body;

    if (!voucherType) {
        res.status(400); throw new Error('voucherType is required for issuing a voucher');
    }

    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
        res.status(400); throw new Error('Valid positive voucher amount is required');
    }

    let voucher;

    try {
        let resolvedPartyName = partyName || '';

        // Handle party name resolution and party validation
        if (voucherType === 'customer_advance_refund') {
            if (!customerId) throw new Error('customerId is required for Customer Advance Refund');
            const c = await Customer.findById(customerId);
            if (!c) throw new Error('Customer not found');
            resolvedPartyName = c.displayName || c.companyName || `${c.firstName} ${c.lastName}`;
        } else if (voucherType === 'supplier_payment') {
            if (!supplierId) throw new Error('supplierId is required for Supplier Payment');
            const Supplier = (await import('../models/Supplier.js')).default;
            const s = await Supplier.findById(supplierId);
            if (!s) throw new Error('Supplier not found');
            resolvedPartyName = s.displayName || s.companyName;
        } else if (voucherType === 'labor_advance' || voucherType === 'salary_advance') {
            if (!employeeId) throw new Error('Employee selection is required for Labor Advance Voucher');
            const Employee = (await import('../models/Employee.js')).default;
            const emp = await Employee.findById(employeeId);
            if (!emp) throw new Error('Employee not found');
            resolvedPartyName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode || 'Employee';
        }

        // Update bank account if provided
        if (bankAccountId) {
            const bankAccount = await BankAccount.findById(bankAccountId);
            if (!bankAccount) throw new Error('Selected bank account not found');
            bankAccount.balance = +(bankAccount.balance - numAmount).toFixed(2);
            await bankAccount.save();
        }

        // Create Voucher payment doc
        voucher = new Payment({
            direction: 'paid',
            voucherType,
            voucherCategory: voucherType,
            customerId: voucherType === 'customer_advance_refund' ? customerId : undefined,
            supplierId: voucherType === 'supplier_payment' ? supplierId : undefined,
            employeeId: (voucherType === 'labor_advance' || voucherType === 'salary_advance') ? employeeId : undefined,
            partyName: resolvedPartyName,
            bankAccountId,
            amount: numAmount,
            method,
            chequeNumber,
            chequeDate: chequeDate ? new Date(chequeDate) : undefined,
            bankName,
            transactionReference,
            hireNoteNumber,
            vehicleNo,
            transportDriver,
            notes,
            signatureNote,
            allocations,
            receivedBy: req.user._id,
            createdBy: req.user._id,
        });

        await voucher.save();

        // If voucher is labor_advance or salary_advance, auto-create SalaryAdvance record for payroll deduction
        if ((voucherType === 'labor_advance' || voucherType === 'salary_advance') && employeeId) {
            const SalaryAdvance = (await import('../models/SalaryAdvance.js')).default;
            await SalaryAdvance.create([{
                employeeId,
                date: voucher.paymentDate || new Date(),
                advanceType: 'amount',
                amount: numAmount,
                reason: notes || `Payment Voucher Advance: ${voucher.paymentNumber}`,
                status: 'approved',
                approvedBy: req.user._id,
                approvedAt: new Date(),
                createdBy: req.user._id,
                paymentId: voucher._id,
            }]);
        }

        // Apply allocations or update document amounts
        for (const alloc of allocations) {
            if (alloc.documentType === 'invoice' && alloc.documentId) {
                const inv = await Invoice.findById(alloc.documentId);
                if (inv) {
                    if (voucherType === 'customer_advance_refund') {
                        inv.amountPaid = Math.max(0, +(inv.amountPaid - alloc.amount).toFixed(2));
                    } else {
                        inv.amountPaid = +(inv.amountPaid + alloc.amount).toFixed(2);
                    }
                    inv.lastPaymentDate = voucher.paymentDate;
                    await inv.save();
                }
            } else if (alloc.documentType === 'bill' && alloc.documentId) {
                const bill = await Bill.findById(alloc.documentId);
                if (bill) {
                    bill.amountPaid = +(bill.amountPaid + alloc.amount).toFixed(2);
                    bill.lastPaymentDate = voucher.paymentDate;
                    await bill.save();
                }
            }
        }

        // Update customer balance if advance refund
        if (voucherType === 'customer_advance_refund' && customerId) {
            await updateCustomerBalance(customerId);
        }

        // Broadcast financial update
        try {
            broadcast('financial_update', {
                message: `New Voucher issued: ${voucher.paymentNumber} (${voucherType})`,
            });
        } catch (_) {}

        const populated = await Payment.findById(voucher._id)
            .populate('customerId', 'displayName customerCode companyName')
            .populate('supplierId', 'displayName supplierCode companyName')
            .populate('employeeId', 'firstName lastName employeeCode')
            .populate('bankAccountId', 'bankName accountNumber accountName')
            .populate('receivedBy', 'firstName lastName');

        res.status(201).json({ success: true, data: populated });
    } catch (err) {
        res.status(400);
        throw new Error(err.message || 'Failed to issue voucher');
    }
});

/**
 * GET /api/payments/linkable-documents
 * Search for Invoices, Quotations, Estimates, Bills, GRNs for document linking during Voucher / Receipt entry
 */
export const searchLinkableDocuments = asyncHandler(async (req, res) => {
    const { customerId, supplierId, search, type } = req.query;
    const documents = [];

    // Customer documents (Invoices, Quotations, Estimates)
    if (customerId || type === 'customer') {
        const queryFilter = {};
        if (customerId) queryFilter.customerId = customerId;

        // Invoices
        const invList = await Invoice.find(queryFilter)
            .select('_id invoiceNumber invoiceCode grandTotal amountPaid status createdAt')
            .sort({ createdAt: -1 })
            .limit(30);

        invList.forEach(inv => {
            const balanceDue = +(inv.grandTotal - (inv.amountPaid || 0)).toFixed(2);
            documents.push({
                documentType: 'invoice',
                documentId: inv._id,
                documentNumber: inv.invoiceNumber || inv.invoiceCode,
                totalAmount: inv.grandTotal,
                amountPaid: inv.amountPaid || 0,
                balanceDue: balanceDue > 0 ? balanceDue : 0,
                status: inv.status,
                label: `Invoice: ${inv.invoiceNumber || inv.invoiceCode} (Total: LKR ${inv.grandTotal.toLocaleString()})`,
            });
        });

        // Quotations & Estimates
        const Quotation = (await import('../models/Quotation.js')).default;
        const qList = await Quotation.find(queryFilter)
            .select('_id quotationCode quoteNumber documentType grandTotal advanceAmount balanceAmount status createdAt')
            .sort({ createdAt: -1 })
            .limit(30);

        qList.forEach(q => {
            const adv = Number(q.advanceAmount || 0);
            const bal = q.balanceAmount !== undefined ? Number(q.balanceAmount) : Math.max(0, Number(q.grandTotal || 0) - adv);
            documents.push({
                documentType: q.documentType || 'quotation',
                documentId: q._id,
                documentNumber: q.quoteNumber || q.quotationCode,
                totalAmount: q.grandTotal,
                amountPaid: adv,
                balanceDue: bal,
                status: q.status,
                label: `${q.documentType === 'estimate' ? 'Estimate' : 'Quotation'}: ${q.quoteNumber || q.quotationCode} (Balance: LKR ${bal.toLocaleString()})`,
            });
        });
    }

    // Supplier documents (Bills & GRNs)
    if (supplierId || type === 'supplier') {
        const queryFilter = {};
        if (supplierId) queryFilter.supplierId = supplierId;

        const billList = await Bill.find(queryFilter)
            .select('_id billNumber totalAmount amountPaid status createdAt')
            .sort({ createdAt: -1 })
            .limit(30);

        billList.forEach(b => {
            const balanceDue = +(b.totalAmount - (b.amountPaid || 0)).toFixed(2);
            documents.push({
                documentType: 'bill',
                documentId: b._id,
                documentNumber: b.billNumber,
                totalAmount: b.totalAmount,
                amountPaid: b.amountPaid || 0,
                balanceDue: balanceDue > 0 ? balanceDue : 0,
                status: b.status,
                label: `Supplier Bill: ${b.billNumber} (Total: LKR ${b.totalAmount.toLocaleString()})`,
            });
        });

        const GoodsReceiptNote = (await import('../models/GoodsReceiptNote.js')).default;
        const grnList = await GoodsReceiptNote.find(queryFilter)
            .select('_id grnNumber totalAmount status createdAt')
            .sort({ createdAt: -1 })
            .limit(30);

        grnList.forEach(grn => {
            documents.push({
                documentType: 'grn',
                documentId: grn._id,
                documentNumber: grn.grnNumber,
                totalAmount: grn.totalAmount || 0,
                amountPaid: 0,
                balanceDue: grn.totalAmount || 0,
                status: grn.status,
                label: `GRN: ${grn.grnNumber}`,
            });
        });
    }

    // Filter by search text if provided
    let results = documents;
    if (search) {
        const s = search.toLowerCase();
        results = documents.filter(d => 
            d.documentNumber.toLowerCase().includes(s) || 
            d.label.toLowerCase().includes(s)
        );
    }

    res.json({ success: true, count: results.length, data: results });
});

/**
 * Set an invoice's paid amount and recompute balance / status (same rules as cancelPayment).
 */
const setInvoicePaidAmount = async (inv, newPaid) => {
    inv.amountPaid = Math.max(0, +Number(newPaid).toFixed(2));
    inv.balanceDue = Math.max(0, +(Number(inv.grandTotal || 0) - Number(inv.amountPaid)).toFixed(2));
    if (inv.amountPaid <= 0) {
        inv.paymentStatus = 'unpaid';
        inv.fullyPaidAt = null;
    } else if (inv.amountPaid < inv.grandTotal) {
        inv.paymentStatus = 'partially_paid';
        inv.fullyPaidAt = null;
    } else {
        inv.paymentStatus = 'paid';
        if (!inv.fullyPaidAt) inv.fullyPaidAt = new Date();
    }
    await inv.save();
};

/**
 * Change one allocation of a receipt by `delta` (positive = more paid, negative = less paid)
 * and keep the linked Invoice / Quotation / Estimate in sync.
 */
const applyAllocationDelta = async (alloc, delta) => {
    if (!delta) return;
    const Quotation = (await import('../models/Quotation.js')).default;

    if (alloc.documentType === 'invoice') {
        const inv = await Invoice.findById(alloc.documentId);
        if (!inv) return;
        await setInvoicePaidAmount(inv, Number(inv.amountPaid || 0) + delta);

        // Keep the source quotation / estimate in sync (same lookup as createPayment)
        try {
            let quote = null;
            if (inv.sourceDocumentId && (inv.sourceDocumentType === 'quotation' || inv.sourceDocumentType === 'estimate')) {
                quote = await Quotation.findById(inv.sourceDocumentId);
            }
            if (!quote) quote = await Quotation.findOne({ convertedInvoiceId: inv._id });
            if (!quote && inv.sourceDocumentCode) quote = await Quotation.findOne({ quoteNumber: inv.sourceDocumentCode });
            if (!quote && inv.projectId) quote = await Quotation.findOne({ convertedProjectId: inv.projectId });
            if (quote) {
                quote.advanceAmount = Number(inv.amountPaid || 0);
                quote.balanceAmount = Math.max(0, +(Number(quote.grandTotal || inv.grandTotal || 0) - Number(inv.amountPaid || 0)).toFixed(2));
                await quote.save();
            }
        } catch (syncErr) {
            console.error('[Quotation-Invoice Sync on Edit Error]:', syncErr.message);
        }
    } else if (alloc.documentType === 'quotation' || alloc.documentType === 'estimate') {
        const quote = await Quotation.findById(alloc.documentId);
        if (!quote) return;
        const newAdvance = Math.max(0, +(Number(quote.advanceAmount || 0) + delta).toFixed(2));
        quote.advanceAmount = newAdvance;
        quote.balanceAmount = Math.max(0, +(Number(quote.grandTotal || 0) - newAdvance).toFixed(2));
        await quote.save();
        if (quote.convertedInvoiceId) {
            try {
                const inv = await Invoice.findById(quote.convertedInvoiceId);
                if (inv) await setInvoicePaidAmount(inv, newAdvance);
            } catch (invSyncErr) {
                console.error('[Invoice-Quotation Sync on Edit Error]:', invSyncErr.message);
            }
        }
    }
};

/**
 * Edit a payment voucher (money paid out: supplier payment, customer advance refund,
 * labour / salary advance, other vouchers). Called from updatePayment.
 *
 * Safe rules (same idea as receipts):
 *  - A reason is required. The party (supplier / customer / employee) cannot be changed.
 *  - The amount can change only when the voucher is linked to one document (or none) and the
 *    whole amount is on that document. Supplier bills and refunded invoices are corrected.
 *  - Labour / salary advance: the linked salary advance is updated too, but only while
 *    nothing has been deducted from salary yet.
 *  - Bank balances: the old effect is reversed and the new effect applied.
 *  - Every edit is written to the Audit Log.
 */
/**
 * Find the salary advance that a labour / salary advance voucher created.
 * New vouchers store paymentId on the advance; older ones are matched by employee, amount and reason.
 */
const findVoucherAdvance = async (payment) => {
    if (!payment.employeeId) return null;
    const SalaryAdvance = (await import('../models/SalaryAdvance.js')).default;
    const linked = await SalaryAdvance.findOne({ paymentId: payment._id });
    if (linked) return linked;
    const candidates = await SalaryAdvance.find({
        employeeId: payment.employeeId,
        amount: Number(payment.amount || 0),
        paymentId: { $exists: false },
        reason: { $in: [payment.notes, `Payment Voucher Advance: ${payment.paymentNumber}`].filter(Boolean) },
    });
    return candidates.length === 1 ? candidates[0] : null;
};
const isAdvanceDeducted = (adv) => Boolean(adv && (adv.isDeducted || Number(adv.amountPaid || 0) > 0 || adv.deductedPayrollId || adv.deductedSalaryPaymentId));

const LINKED_PARTY_VOUCHERS = ['customer_advance_refund', 'supplier_payment', 'labor_advance', 'salary_advance'];
const voucherBankApplied = (bankId, method, chequeStatus) =>
    Boolean(bankId) && !(method === 'cheque' && chequeStatus && chequeStatus !== 'cleared');

const updateVoucher = async (req, res, payment) => {
    const body = req.body || {};
    const editReason = String(body.editReason || '').trim();
    if (!editReason) {
        res.status(400);
        throw new Error('Please enter a reason for editing this voucher');
    }

    const EDITABLE_TEXT = ['transactionReference', 'chequeNumber', 'bankName', 'notes', 'signatureNote', 'hireNoteNumber', 'vehicleNo', 'transportDriver'];
    if (!LINKED_PARTY_VOUCHERS.includes(payment.voucherType)) EDITABLE_TEXT.push('partyName');

    const before = {
        amount: Number(payment.amount || 0),
        method: payment.method,
        bankAccountId: payment.bankAccountId ? String(payment.bankAccountId) : null,
        paymentDate: payment.paymentDate,
        chequeDate: payment.chequeDate,
    };
    EDITABLE_TEXT.forEach((k) => { before[k] = payment[k] ?? ''; });

    const newAmount = body.amount !== undefined && body.amount !== '' ? +Number(body.amount).toFixed(2) : before.amount;
    if (!(newAmount > 0)) {
        res.status(400);
        throw new Error('Amount must be greater than zero');
    }
    const newMethod = body.method || before.method;
    const newBankAccountId = body.bankAccountId !== undefined
        ? (body.bankAccountId ? String(body.bankAccountId) : null)
        : before.bankAccountId;
    // Keep the cheque status as it is (vouchers are normally created without one)
    const newChequeStatus = newMethod === 'cheque' ? payment.chequeStatus : undefined;

    // ── Amount change rules ──
    const delta = +(newAmount - before.amount).toFixed(2);
    const allocations = Array.isArray(payment.allocations) ? payment.allocations : [];
    const allocatedTotal = allocations.reduce((s, a) => s + Number(a.amount || 0), 0);
    let allocToChange = null;
    let advanceToChange = null;
    const blocked = (msg) => { res.status(400); throw new Error(msg); };

    if (delta !== 0) {
        if (allocations.length > 1) {
            blocked('This voucher is split across several documents, so the amount cannot be edited. Cancel it and create a new voucher instead.');
        }
        if (allocations.length === 1) {
            if (Math.abs(allocatedTotal - before.amount) > 0.01) {
                blocked('Only part of this voucher is applied to the document, so the amount cannot be edited. Cancel it and create a new voucher instead.');
            }
            allocToChange = allocations[0];
            if (allocToChange.documentType === 'bill') {
                if (delta > 0) {
                    const bill = await Bill.findById(allocToChange.documentId);
                    if (bill && delta > Number(bill.balanceDue || 0) + 0.01) {
                        blocked(`Bill ${bill.billNumber || ''} only has Rs. ${Number(bill.balanceDue || 0).toLocaleString('en-LK')} left to pay. The amount can be increased by that much at most.`);
                    }
                }
            } else if (allocToChange.documentType === 'invoice' && payment.voucherType === 'customer_advance_refund') {
                if (delta > 0) {
                    const inv = await Invoice.findById(allocToChange.documentId);
                    if (inv && delta > Number(inv.amountPaid || 0) + 0.01) {
                        blocked(`Invoice ${inv.invoiceNumber} only has Rs. ${Number(inv.amountPaid || 0).toLocaleString('en-LK')} paid, so the refund cannot be increased by more than that.`);
                    }
                }
            } else {
                blocked('The amount of this voucher cannot be edited because of the document it is linked to. Cancel it and create a new voucher instead.');
            }
        }
        if ((payment.voucherType === 'labor_advance' || payment.voucherType === 'salary_advance') && payment.employeeId) {
            advanceToChange = await findVoucherAdvance(payment);
            if (!advanceToChange) {
                blocked('The salary advance linked to this voucher could not be found, so the amount cannot be edited. Cancel it and create a new voucher instead.');
            }
            if (isAdvanceDeducted(advanceToChange)) {
                blocked('Part of this advance has already been deducted from salary, so the amount cannot be edited.');
            }
        }
    }

    // ── Bank balances: reverse the old effect (money back), apply the new one (money out) ──
    const oldApplied = voucherBankApplied(before.bankAccountId, before.method, payment.chequeStatus);
    const newApplied = voucherBankApplied(newBankAccountId, newMethod, newChequeStatus);
    if (newApplied) {
        const exists = await BankAccount.findById(newBankAccountId);
        if (!exists) blocked('Company bank account not found');
    }
    const touchedBanks = new Set();
    if (oldApplied) {
        const oldBank = await BankAccount.findById(before.bankAccountId);
        if (oldBank) {
            oldBank.balance = +(Number(oldBank.balance || 0) + before.amount).toFixed(2);
            await oldBank.save();
            touchedBanks.add(String(oldBank._id));
        }
    }
    if (newApplied) {
        const newBank = await BankAccount.findById(newBankAccountId);
        newBank.balance = +(Number(newBank.balance || 0) - newAmount).toFixed(2);
        await newBank.save();
        touchedBanks.add(String(newBank._id));
    }

    // ── Linked documents ──
    if (allocToChange && delta !== 0) {
        if (allocToChange.documentType === 'bill') {
            const bill = await Bill.findById(allocToChange.documentId);
            if (bill) {
                bill.amountPaid = Math.max(0, +(Number(bill.amountPaid || 0) + delta).toFixed(2));
                await bill.save(); // the Bill model recalculates balanceDue and paymentStatus
            }
        } else if (allocToChange.documentType === 'invoice') {
            const inv = await Invoice.findById(allocToChange.documentId);
            if (inv) await setInvoicePaidAmount(inv, Number(inv.amountPaid || 0) - delta);
        }
        allocToChange.amount = +(Number(allocToChange.amount || 0) + delta).toFixed(2);
    }
    if (advanceToChange && delta !== 0) {
        advanceToChange.amount = newAmount;
        advanceToChange.installmentAmount = 0; // recalculated on save
        if (!advanceToChange.paymentId) advanceToChange.paymentId = payment._id;
        await advanceToChange.save();
    }

    // ── Save the voucher ──
    payment.amount = newAmount;
    payment.method = newMethod;
    payment.bankAccountId = newBankAccountId || undefined;
    payment.chequeStatus = newChequeStatus;
    if (body.paymentDate) payment.paymentDate = new Date(body.paymentDate);
    if (body.chequeDate !== undefined) payment.chequeDate = body.chequeDate ? new Date(body.chequeDate) : undefined;
    EDITABLE_TEXT.forEach((k) => {
        if (body[k] !== undefined) payment[k] = typeof body[k] === 'string' ? body[k].trim() : body[k];
    });
    await payment.save();

    if (payment.voucherType === 'customer_advance_refund' && payment.customerId) {
        await updateCustomerBalance(payment.customerId);
    }

    // ── Audit log ──
    const after = {
        amount: payment.amount,
        method: payment.method,
        bankAccountId: payment.bankAccountId ? String(payment.bankAccountId) : null,
        paymentDate: payment.paymentDate,
        chequeDate: payment.chequeDate,
    };
    EDITABLE_TEXT.forEach((k) => { after[k] = payment[k] ?? ''; });
    const changes = {};
    const previousData = {};
    Object.keys(after).forEach((k) => {
        const a = after[k] instanceof Date ? after[k].toISOString() : after[k];
        const b = before[k] instanceof Date ? before[k].toISOString() : before[k];
        if (String(a ?? '') !== String(b ?? '')) {
            changes[k] = after[k];
            previousData[k] = before[k];
        }
    });
    await createAuditLog({
        action: 'update',
        module: 'finance',
        documentId: payment._id,
        documentCode: payment.paymentNumber,
        description: `Payment voucher ${payment.paymentNumber} edited. Reason: ${editReason}`,
        changes: { ...changes, editReason },
        previousData,
        req,
    });

    try {
        broadcast('financial_update', { message: `Voucher ${payment.paymentNumber} was edited` });
        for (const bankId of touchedBanks) {
            const acc = await BankAccount.findById(bankId);
            if (acc) broadcast('bank_balance_update', { bankAccountId: acc._id, balance: acc.balance });
        }
    } catch (_) {}

    const populated = await Payment.findById(payment._id)
        .populate('customerId', 'displayName customerCode primaryContact billingAddress')
        .populate('supplierId', 'displayName supplierCode primaryContact address')
        .populate('employeeId', 'firstName lastName employeeCode')
        .populate('bankAccountId', 'bankName accountNumber accountName')
        .populate('receivedBy', 'firstName lastName fullName signature')
        .populate('createdBy', 'firstName lastName fullName signature');

    res.json({
        success: true,
        message: `Voucher ${payment.paymentNumber} updated. Balances have been recalculated.`,
        data: populated,
    });
};

/**
 * PUT /api/payments/:id
 * Edit a customer payment receipt.
 *
 * Safe rules:
 *  - Only confirmed receipts (money received) can be edited. Vouchers and cancelled receipts cannot.
 *  - The customer and the linked documents cannot be changed (cancel and re-create the receipt for that).
 *  - The amount can be changed only when the receipt is linked to one document (or none) and the
 *    whole amount is on that document. Then the invoice / quotation paid amount moves by the difference.
 *  - Bank account, method, date, reference, cheque details, phone, vehicle no. and notes can be changed.
 *  - Bank balances are corrected: the old effect is reversed and the new effect applied.
 *  - Every edit is written to the Audit Log with the old and new values.
 */
export const updatePayment = asyncHandler(async (req, res) => {
    const payment = await Payment.findById(req.params.id);
    if (!payment) {
        res.status(404);
        throw new Error('Payment not found');
    }
    if (payment.status === 'cancelled') {
        res.status(400);
        throw new Error('A cancelled receipt cannot be edited');
    }
    if (payment.direction === 'paid' || payment.voucherType) {
        // Payment vouchers (money paid out) have their own rules
        return updateVoucher(req, res, payment);
    }

    const body = req.body || {};
    const editReason = String(body.editReason || '').trim();
    if (!editReason) {
        res.status(400);
        throw new Error('Please enter a reason for editing this receipt');
    }

    const EDITABLE_TEXT = ['transactionReference', 'chequeNumber', 'bankName', 'customerPhone', 'vehicleNo', 'notes', 'partyName'];
    const before = {
        amount: Number(payment.amount || 0),
        method: payment.method,
        bankAccountId: payment.bankAccountId ? String(payment.bankAccountId) : null,
        chequeStatus: payment.chequeStatus,
        paymentDate: payment.paymentDate,
        chequeDate: payment.chequeDate,
    };
    EDITABLE_TEXT.forEach((k) => { before[k] = payment[k] ?? ''; });

    // ── New values ──
    const newAmount = body.amount !== undefined && body.amount !== '' ? +Number(body.amount).toFixed(2) : before.amount;
    if (!(newAmount > 0)) {
        res.status(400);
        throw new Error('Amount must be greater than zero');
    }
    const newMethod = body.method || before.method;
    const newBankAccountId = body.bankAccountId !== undefined
        ? (body.bankAccountId ? String(body.bankAccountId) : null)
        : before.bankAccountId;
    if (newMethod !== 'cash' && newMethod !== 'cheque' && !newBankAccountId) {
        res.status(400);
        throw new Error('Select the company bank account for this payment method');
    }
    let newChequeStatus = before.chequeStatus;
    if (newMethod === 'cheque' && before.method !== 'cheque') newChequeStatus = 'pending';
    if (newMethod !== 'cheque') newChequeStatus = undefined;

    // ── Amount change rules ──
    const delta = +(newAmount - before.amount).toFixed(2);
    const allocations = Array.isArray(payment.allocations) ? payment.allocations : [];
    const allocatedTotal = allocations.reduce((s, a) => s + Number(a.amount || 0), 0);
    let allocToChange = null;
    if (delta !== 0) {
        if (allocations.length > 1) {
            res.status(400);
            throw new Error('This receipt is split across several documents, so the amount cannot be edited. Cancel it and create a new receipt instead.');
        }
        if (allocations.length === 1) {
            if (Math.abs(allocatedTotal - before.amount) > 0.01) {
                res.status(400);
                throw new Error('Only part of this receipt is applied to the document, so the amount cannot be edited. Cancel it and create a new receipt instead.');
            }
            allocToChange = allocations[0];
            if (allocToChange.documentType === 'bill') {
                res.status(400);
                throw new Error('This receipt cannot be edited');
            }
            // Do not allow paying more than the document still owes
            if (delta > 0) {
                if (allocToChange.documentType === 'invoice') {
                    const inv = await Invoice.findById(allocToChange.documentId);
                    if (inv && delta > Number(inv.balanceDue || 0) + 0.01) {
                        res.status(400);
                        throw new Error(`Invoice ${inv.invoiceNumber} only has Rs. ${Number(inv.balanceDue || 0).toLocaleString('en-LK')} left to pay. The amount can be increased by that much at most.`);
                    }
                } else if (allocToChange.documentType === 'quotation' || allocToChange.documentType === 'estimate') {
                    const Quotation = (await import('../models/Quotation.js')).default;
                    const quote = await Quotation.findById(allocToChange.documentId);
                    if (quote) {
                        const bal = quote.balanceAmount !== undefined ? Number(quote.balanceAmount) : Math.max(0, Number(quote.grandTotal || 0) - Number(quote.advanceAmount || 0));
                        if (delta > bal + 0.01) {
                            res.status(400);
                            throw new Error(`${quote.quoteNumber || 'This document'} only has Rs. ${bal.toLocaleString('en-LK')} left to pay. The amount can be increased by that much at most.`);
                        }
                    }
                }
            }
        }
    }

    // ── Bank account balances: reverse old effect, apply new effect ──
    const oldApplied = before.bankAccountId && !(before.method === 'cheque' && before.chequeStatus !== 'cleared');
    const newApplied = newBankAccountId && !(newMethod === 'cheque' && newChequeStatus !== 'cleared');
    let newBank = null;
    if (newApplied) {
        newBank = await BankAccount.findById(newBankAccountId);
        if (!newBank) {
            res.status(400);
            throw new Error('Company bank account not found');
        }
    }
    const touchedBanks = new Set();
    if (oldApplied) {
        const oldBank = await BankAccount.findById(before.bankAccountId);
        if (oldBank) {
            oldBank.balance = +(Number(oldBank.balance || 0) - before.amount).toFixed(2);
            await oldBank.save();
            touchedBanks.add(String(oldBank._id));
        }
    }
    if (newApplied) {
        newBank = await BankAccount.findById(newBankAccountId); // re-read in case it is the same account
        newBank.balance = +(Number(newBank.balance || 0) + newAmount).toFixed(2);
        await newBank.save();
        touchedBanks.add(String(newBank._id));
    }

    // ── Documents ──
    if (allocToChange && delta !== 0) {
        await applyAllocationDelta(allocToChange, delta);
        allocToChange.amount = +(Number(allocToChange.amount || 0) + delta).toFixed(2);
    }

    // ── Save the receipt ──
    payment.amount = newAmount;
    payment.method = newMethod;
    payment.bankAccountId = newBankAccountId || undefined;
    payment.chequeStatus = newChequeStatus;
    if (body.paymentDate) payment.paymentDate = new Date(body.paymentDate);
    if (body.chequeDate !== undefined) payment.chequeDate = body.chequeDate ? new Date(body.chequeDate) : undefined;
    EDITABLE_TEXT.forEach((k) => {
        if (body[k] !== undefined) payment[k] = typeof body[k] === 'string' ? body[k].trim() : body[k];
    });
    await payment.save();

    if (payment.customerId) {
        await updateCustomerBalance(payment.customerId);
    }

    // ── Audit log (only the fields that changed) ──
    const after = {
        amount: payment.amount,
        method: payment.method,
        bankAccountId: payment.bankAccountId ? String(payment.bankAccountId) : null,
        chequeStatus: payment.chequeStatus,
        paymentDate: payment.paymentDate,
        chequeDate: payment.chequeDate,
    };
    EDITABLE_TEXT.forEach((k) => { after[k] = payment[k] ?? ''; });
    const changes = {};
    const previousData = {};
    Object.keys(after).forEach((k) => {
        const a = after[k] instanceof Date ? after[k].toISOString() : after[k];
        const b = before[k] instanceof Date ? before[k].toISOString() : before[k];
        if (String(a ?? '') !== String(b ?? '')) {
            changes[k] = after[k];
            previousData[k] = before[k];
        }
    });
    await createAuditLog({
        action: 'update',
        module: 'finance',
        documentId: payment._id,
        documentCode: payment.paymentNumber,
        description: `Receipt ${payment.paymentNumber} edited. Reason: ${editReason}`,
        changes: { ...changes, editReason },
        previousData,
        req,
    });

    try {
        broadcast('financial_update', { message: `Receipt ${payment.paymentNumber} was edited` });
        for (const bankId of touchedBanks) {
            const acc = await BankAccount.findById(bankId);
            if (acc) broadcast('bank_balance_update', { bankAccountId: acc._id, balance: acc.balance });
        }
    } catch (_) {}

    const populated = await Payment.findById(payment._id)
        .populate('customerId', 'displayName customerCode primaryContact billingAddress')
        .populate('bankAccountId', 'bankName accountNumber accountName')
        .populate('receivedBy', 'firstName lastName fullName signature')
        .populate('createdBy', 'firstName lastName fullName signature');

    res.json({
        success: true,
        message: `Receipt ${payment.paymentNumber} updated. Balances have been recalculated.`,
        data: populated,
    });
});

/**
 * PUT /api/payments/:id/cancel
 * Cancel a payment or voucher, reversing allocations on Invoices, Quotations, Estimates, Bills, BankAccount, and Customer balances.
 */
export const cancelPayment = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { reason = 'Cancelled by user' } = req.body;

    const payment = await Payment.findById(id);
    if (!payment) {
        res.status(404);
        throw new Error('Payment not found');
    }

    if (payment.status === 'cancelled') {
        res.status(400);
        throw new Error('This payment is already cancelled');
    }

    const isRefundVoucher = payment.direction === 'paid' && payment.voucherType === 'customer_advance_refund';

    // 0. Labour / salary advance voucher: the advance must not have been deducted from salary yet
    let advanceToCancel = null;
    if (payment.voucherType === 'labor_advance' || payment.voucherType === 'salary_advance') {
        advanceToCancel = await findVoucherAdvance(payment);
        if (isAdvanceDeducted(advanceToCancel)) {
            res.status(400);
            throw new Error('This advance has already been deducted from salary (fully or partly), so the voucher cannot be cancelled.');
        }
    }

    // 1. Reverse Bank Account balance if it was adjusted
    const isChequePending = payment.direction === 'paid'
        ? (payment.method === 'cheque' && !!payment.chequeStatus && payment.chequeStatus !== 'cleared')
        : (payment.method === 'cheque' && payment.chequeStatus !== 'cleared');
    if (payment.bankAccountId && !isChequePending) {
        const bankAccount = await BankAccount.findById(payment.bankAccountId);
        if (bankAccount) {
            const payAmount = Number(payment.amount || 0);
            if (payment.direction === 'received') {
                bankAccount.balance = +(bankAccount.balance - payAmount).toFixed(2);
            } else if (payment.direction === 'paid') {
                bankAccount.balance = +(bankAccount.balance + payAmount).toFixed(2);
            }
            await bankAccount.save();

            try {
                broadcast('bank_balance_update', {
                    bankAccountId: payment.bankAccountId,
                    balance: bankAccount.balance,
                });
            } catch (_) {}
        }
    }

    // 2. Reverse allocations across Invoices, Quotations, Estimates, and Bills
    const allocations = Array.isArray(payment.allocations) ? payment.allocations : [];
    for (const alloc of allocations) {
        const allocAmt = Number(alloc.amount || 0);
        if (allocAmt <= 0) continue;

        if (alloc.documentType === 'invoice') {
            const inv = await Invoice.findById(alloc.documentId);
            if (inv) {
                // A customer refund voucher reduced the invoice's paid amount, so cancelling it adds it back.
                inv.amountPaid = isRefundVoucher
                    ? +(Number(inv.amountPaid || 0) + allocAmt).toFixed(2)
                    : Math.max(0, +(Number(inv.amountPaid || 0) - allocAmt).toFixed(2));
                inv.balanceDue = Math.max(0, +(Number(inv.grandTotal || 0) - Number(inv.amountPaid)).toFixed(2));
                if (inv.amountPaid <= 0) {
                    inv.paymentStatus = 'unpaid';
                    inv.fullyPaidAt = null;
                } else if (inv.amountPaid < inv.grandTotal) {
                    inv.paymentStatus = 'partially_paid';
                    inv.fullyPaidAt = null;
                } else {
                    inv.paymentStatus = 'paid';
                }

                // Recalculate lastPaymentDate
                const lastPay = await Payment.findOne({
                    'allocations.documentId': inv._id,
                    status: 'confirmed',
                    _id: { $ne: payment._id }
                }).sort({ paymentDate: -1 });
                inv.lastPaymentDate = lastPay ? lastPay.paymentDate : null;

                await inv.save();

                // Synchronize with source Quotation / Estimate if this invoice originated from one
                try {
                    const Quotation = (await import('../models/Quotation.js')).default;
                    let quote = null;
                    if (inv.sourceDocumentId && (inv.sourceDocumentType === 'quotation' || inv.sourceDocumentType === 'estimate')) {
                        quote = await Quotation.findById(inv.sourceDocumentId);
                    }
                    if (!quote) quote = await Quotation.findOne({ convertedInvoiceId: inv._id });
                    if (!quote && inv.sourceDocumentCode) quote = await Quotation.findOne({ quoteNumber: inv.sourceDocumentCode });
                    if (!quote && inv.projectId) quote = await Quotation.findOne({ convertedProjectId: inv.projectId });

                    if (quote) {
                        quote.advanceAmount = Number(inv.amountPaid || 0);
                        quote.balanceAmount = Math.max(0, +(Number(quote.grandTotal || inv.grandTotal || 0) - Number(inv.amountPaid || 0)).toFixed(2));
                        await quote.save();
                    }
                } catch (syncErr) {
                    console.error('[Quotation-Invoice Sync on Cancel Error]:', syncErr.message);
                }
            }
        } else if (alloc.documentType === 'quotation' || alloc.documentType === 'estimate') {
            const Quotation = (await import('../models/Quotation.js')).default;
            const quote = await Quotation.findById(alloc.documentId);
            if (quote) {
                const newAdvance = Math.max(0, +(Number(quote.advanceAmount || 0) - allocAmt).toFixed(2));
                quote.advanceAmount = newAdvance;
                quote.balanceAmount = Math.max(0, +(Number(quote.grandTotal || 0) - newAdvance).toFixed(2));
                await quote.save();

                // Synchronize with converted invoice if one exists
                if (quote.convertedInvoiceId) {
                    try {
                        const inv = await Invoice.findById(quote.convertedInvoiceId);
                        if (inv) {
                            inv.amountPaid = newAdvance;
                            inv.balanceDue = Math.max(0, +(Number(inv.grandTotal || 0) - newAdvance).toFixed(2));
                            if (inv.amountPaid <= 0) {
                                inv.paymentStatus = 'unpaid';
                                inv.fullyPaidAt = null;
                            } else if (inv.amountPaid < inv.grandTotal) {
                                inv.paymentStatus = 'partially_paid';
                                inv.fullyPaidAt = null;
                            } else {
                                inv.paymentStatus = 'paid';
                            }
                            const lastPay = await Payment.findOne({
                                'allocations.documentId': inv._id,
                                status: 'confirmed',
                                _id: { $ne: payment._id }
                            }).sort({ paymentDate: -1 });
                            inv.lastPaymentDate = lastPay ? lastPay.paymentDate : null;
                            await inv.save();
                        }
                    } catch (invSyncErr) {
                        console.error('[Invoice-Quotation Sync on Cancel Error]:', invSyncErr.message);
                    }
                }
            }
        } else if (alloc.documentType === 'bill') {
            const bill = await Bill.findById(alloc.documentId);
            if (bill) {
                bill.amountPaid = Math.max(0, +(Number(bill.amountPaid || 0) - allocAmt).toFixed(2));
                bill.balanceDue = Math.max(0, +(Number(bill.grandTotal || 0) - Number(bill.amountPaid)).toFixed(2));
                if (bill.amountPaid <= 0) {
                    bill.paymentStatus = 'unpaid';
                } else if (bill.amountPaid < bill.grandTotal) {
                    bill.paymentStatus = 'partially_paid';
                } else {
                    bill.paymentStatus = 'paid';
                }
                const lastPay = await Payment.findOne({
                    'allocations.documentId': bill._id,
                    status: 'confirmed',
                    _id: { $ne: payment._id }
                }).sort({ paymentDate: -1 });
                bill.lastPaymentDate = lastPay ? lastPay.paymentDate : null;
                await bill.save();
            }
        }
    }

    // 3. Update customer balance (receipts and customer refund vouchers)
    if (payment.customerId && (payment.direction === 'received' || isRefundVoucher)) {
        await updateCustomerBalance(payment.customerId);
    }

    // 3b. Stop the salary advance so it is not deducted from salary
    if (advanceToCancel) {
        advanceToCancel.status = 'rejected';
        advanceToCancel.rejectedAt = new Date();
        advanceToCancel.rejectedBy = req.user._id;
        advanceToCancel.rejectedReason = `Voucher ${payment.paymentNumber || ''} cancelled`;
        await advanceToCancel.save();
    }

    // 4. Mark payment as cancelled
    payment.status = 'cancelled';
    payment.cancellationReason = reason;
    payment.cancelledAt = new Date();
    payment.cancelledBy = req.user._id;
    await payment.save();

    // 5. Broadcast updates
    try {
        broadcast('payment_cancelled', {
            paymentId: payment._id,
            paymentNumber: payment.paymentNumber,
            direction: payment.direction,
            amount: payment.amount,
        });
        broadcast('financial_update', {
            message: `Payment ${payment.paymentNumber || id} has been cancelled`,
        });
    } catch (_) {}

    const populated = await Payment.findById(payment._id)
        .populate('customerId', 'displayName customerCode primaryContact billingAddress')
        .populate('supplierId', 'displayName supplierCode primaryContact address')
        .populate('bankAccountId', 'bankName accountNumber accountName')
        .populate('receivedBy', 'firstName lastName fullName signature')
        .populate('createdBy', 'firstName lastName fullName signature')
        .populate('cancelledBy', 'firstName lastName fullName');

    res.json({
        success: true,
        message: `Payment ${payment.paymentNumber || id} cancelled successfully. Balances have been recalculated.`,
        data: populated,
    });
});

/**
 * GET /api/payments/document-summary/:documentId
 * Fetch Payment History Audit & Total Paid Summary for a given document (Invoice, Quotation, Estimate, Bill, GRN, etc.)
 */
export const getDocumentPaymentSummary = asyncHandler(async (req, res) => {
    const { documentId } = req.params;
    if (!documentId) {
        res.status(400); throw new Error('documentId is required');
    }

    // Find all payments / vouchers where allocations contain this documentId
    const payments = await Payment.find({
        'allocations.documentId': documentId,
    })
    .populate('customerId', 'displayName customerCode companyName')
    .populate('supplierId', 'displayName supplierCode companyName')
    .populate('receivedBy', 'firstName lastName')
    .populate('createdBy', 'firstName lastName')
    .populate('cancelledBy', 'firstName lastName')
    .sort({ paymentDate: -1 });

    let totalPaidSoFar = 0;
    const auditLogs = payments.map(p => {
        const alloc = p.allocations.find(a => a.documentId?.toString() === documentId.toString());
        const allocAmount = alloc ? alloc.amount : p.amount;
        
        const isCancelled = p.status === 'cancelled';
        if (!isCancelled) {
            // Receipts add to net paid; Advance Refunds deduct from net paid
            if (p.direction === 'paid' || p.voucherType === 'customer_advance_refund') {
                totalPaidSoFar -= allocAmount;
            } else {
                totalPaidSoFar += allocAmount;
            }
        }

        return {
            paymentId: p._id,
            paymentNumber: p.paymentNumber,
            direction: p.direction,
            voucherType: p.voucherType,
            status: p.status || 'confirmed',
            cancellationReason: p.cancellationReason,
            cancelledAt: p.cancelledAt,
            cancelledByName: p.cancelledBy ? `${p.cancelledBy.firstName || ''} ${p.cancelledBy.lastName || ''}`.trim() : null,
            paymentDate: p.paymentDate,
            amount: allocAmount,
            totalPaymentAmount: p.amount,
            method: p.method,
            chequeNumber: p.chequeNumber,
            signatureNote: p.signatureNote,
            notes: p.notes,
            partyName: p.partyName,
            handledBy: p.receivedBy ? `${p.receivedBy.firstName || ''} ${p.receivedBy.lastName || ''}`.trim() : 'System Administrator',
        };
    });

    res.json({
        success: true,
        documentId,
        totalPaidSoFar: +totalPaidSoFar.toFixed(2),
        formattedTotalPaid: `LKR ${totalPaidSoFar.toLocaleString('en-LK', { minimumFractionDigits: 2 })}`,
        summaryText: `Total amount settled so far via vouchers/receipts for this document: LKR ${totalPaidSoFar.toLocaleString('en-LK', { minimumFractionDigits: 2 })}`,
        count: auditLogs.length,
        payments: auditLogs,
    });
});

/**
 * GET /api/payments/document-ledger/:documentId
 * All payments for one quotation / estimate / invoice in ledger form (running balance).
 */
export const getDocumentPaymentLedger = asyncHandler(async (req, res) => {
    const ledger = await buildDocumentLedger(req.params.documentId);
    if (!ledger) {
        res.status(404);
        throw new Error('Document not found');
    }
    res.json({ success: true, data: ledger });
});

/**
 * GET /api/payments/:id/receipt
 * Download official PDF receipt/voucher
 */
export const downloadPaymentReceipt = asyncHandler(async (req, res) => {
    const payment = await Payment.findById(req.params.id)
        .populate('customerId', 'displayName companyName primaryContact billingAddress customerCode')
        .populate('supplierId', 'displayName companyName primaryContact address')
        .populate('employeeId', 'firstName lastName callingName')
        .populate('bankAccountId', 'bankName accountNumber accountName branch')
        .populate('receivedBy', 'firstName lastName signature jobTitle')
        .populate('createdBy', 'firstName lastName signature jobTitle')
        .lean();

    if (!payment) {
        res.status(404);
        throw new Error('Payment record not found');
    }

    // Enrich allocations with linked invoice/quotation totals & remaining balance due
    await enrichPaymentWithDocumentDetails(payment);

    const Settings = (await import('../models/Settings.js')).default;
    const settings = await Settings.findOne().lean();
    const { generatePaymentReceiptPDF } = await import('../services/documentPdfService.js');
    const pdfBuffer = await generatePaymentReceiptPDF({ payment, settings });

    const isVoucher = payment.direction === 'paid' || !!payment.voucherType;
    const docType = isVoucher ? 'voucher' : 'receipt';
    const filename = buildDocumentFileName(docType, payment.paymentNumber || payment._id, getDocumentPartyName(payment));

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', pdfContentDisposition(filename));
    res.send(pdfBuffer);
});

/**
 * POST /api/payments/:id/send-sms
 * Manually or re-dispatch payment receipt SMS
 */
export const sendPaymentSms = asyncHandler(async (req, res) => {
    const payment = await Payment.findById(req.params.id)
        .populate('customerId', 'displayName customerCode primaryContact whatsappNumber phone billingAddress')
        .populate('receivedBy', 'firstName lastName fullName signature');
    if (!payment) {
        res.status(404); throw new Error('Payment not found');
    }
    let hostOrigin = req.get('origin') || `${req.protocol}://${req.get('host')}`;
    if (!hostOrigin || hostOrigin.includes('localhost:5000') || hostOrigin.includes(':5000')) {
        hostOrigin = process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',')[0].trim() : 'https://manage.glxgroup.lk';
    }
    if (hostOrigin.includes(',')) hostOrigin = hostOrigin.split(',')[0].trim();

    if (req.body.phone && typeof req.body.phone === 'string' && req.body.phone.trim()) {
        payment.customerPhone = req.body.phone.trim();
        await Payment.updateOne({ _id: payment._id }, { $set: { customerPhone: payment.customerPhone } });
    } else if (!payment.customerPhone && payment.customerId) {
        const phone = payment.customerId.primaryContact?.mobile ||
                      payment.customerId.primaryContact?.phone ||
                      payment.customerId.phone ||
                      payment.customerId.whatsappNumber || '';
        if (phone) {
            payment.customerPhone = phone;
            await Payment.updateOne({ _id: payment._id }, { $set: { customerPhone: phone } });
        }
    }

    const { sendPaymentReceiptSms } = await import('../services/smsService.js');
    const smsResult = await sendPaymentReceiptSms(payment, hostOrigin);
    if (smsResult?.status !== 'sent') {
        return res.status(422).json({
            success: false,
            message: `SMS NOT sent - ${smsResult?.error || 'unknown error'}`,
            sms: smsResult
        });
    }
    res.json({ success: true, message: `Payment receipt SMS sent to ${smsResult.phone}` });
});

/**
 * POST /api/payments/:id/sms-preview  { kind: 'received' | 'cancelled' }
 * Who the payment SMS would go to and its text, for the "Select Recipients & Send SMS" window. Sends nothing.
 */
export const previewPaymentSms = asyncHandler(async (req, res) => {
    const payment = await Payment.findById(req.params.id)
        .populate('customerId', 'displayName companyName customerCode primaryContact whatsappNumber phone');
    if (!payment) {
        res.status(404); throw new Error('Payment not found');
    }
    const { buildPaymentSms } = await import('../services/smsService.js');
    const kind = req.body.kind === 'cancelled' ? 'cancelled' : 'received';
    const sms = await buildPaymentSms(payment, req.get('origin') || '', kind);
    res.json({
        success: true,
        data: { ...sms, kind, paymentId: payment._id, paymentNumber: payment.paymentNumber, savedPhone: payment.customerId?.primaryContact?.mobile || payment.customerId?.primaryContact?.phone || payment.customerId?.phone || '' }
    });
});
