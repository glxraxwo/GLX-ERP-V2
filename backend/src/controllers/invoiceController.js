import { backupDocumentAsPdf, sendInvoiceCreationSms, sendDocumentUpdateSms, sendPublicDocumentSms } from '../services/smsService.js';
import asyncHandler from 'express-async-handler';
import mongoose from 'mongoose';
import Invoice from '../models/Invoice.js';
import Customer from '../models/Customer.js';
import SalesOrder from '../models/SalesOrder.js';
import Warehouse from '../models/Warehouse.js';
import { decreaseStock } from '../services/stockService.js';
import { getNextSequence } from '../models/Counter.js';
import { createAuditLog } from '../utils/auditLogger.js';
import { rememberDocumentWarranty } from '../utils/warrantyOptions.js';

export const deductStockForInvoice = async (invoice, userId) => {
    if (invoice.invoiceType === 'proforma') return; // Proforma NEVER impacts stock
    if (invoice.stockDeducted) return;

    let whId = invoice.warehouseId;
    if (!whId) {
        const wh = await Warehouse.findOne({ deletedAt: null });
        whId = wh?._id;
    }
    if (!whId) return;

    for (const item of invoice.items) {
        const prodId = item.productId || item.product;
        if (!prodId) continue;
        const qty = Number(item.quantity) || 0;
        if (qty <= 0) continue;

        try {
            await decreaseStock({
                productId: prodId,
                warehouseId: whId,
                quantity: qty,
                movementType: 'sale_dispatch',
                sourceDocument: {
                    type: 'invoice',
                    id: invoice._id,
                    number: invoice.invoiceNumber
                },
                reason: `Inventory deduction for Commercial Invoice ${invoice.invoiceNumber}`,
                notes: `Customer: ${invoice.customerSnapshot?.name || invoice.vehicleOwner || 'Customer'} (Vehicle: ${invoice.vehicleNo || 'N/A'})`,
                userId,
                allowNegative: true // Ensures stock movements are ALWAYS generated and inventory is tracked even without prior balance
            });
        } catch (err) {
            console.warn(`[Invoice Stock Deduction] Failed for ${item.productName || prodId}:`, err.message);
        }
    }

    invoice.stockDeducted = true;
    invoice.warehouseId = whId;
    await invoice.save();
};

export const restockStockForInvoice = async (invoice, userId) => {
    // Only restock if stock was actually deducted
    if (!invoice.stockDeducted) return;

    let whId = invoice.warehouseId;
    if (!whId) {
        const wh = await Warehouse.findOne({ deletedAt: null });
        whId = wh?._id;
    }
    if (!whId) return;

    const { increaseStock } = await import('../services/stockService.js');

    for (const item of invoice.items) {
        const prodId = item.productId || item.product;
        if (!prodId) continue;
        const qty = Number(item.quantity) || 0;
        if (qty <= 0) continue;

        try {
            await increaseStock({
                productId: prodId,
                warehouseId: whId,
                quantity: qty,
                costPerUnit: Number(item.unitPrice || 0),
                movementType: 'cancellation_restock',
                sourceDocument: {
                    type: 'invoice',
                    id: invoice._id,
                    number: invoice.invoiceNumber
                },
                reason: `Restock due to cancelled Invoice ${invoice.invoiceNumber}`,
                notes: `Cancellation Restock for ${invoice.customerSnapshot?.name || invoice.vehicleOwner || 'Customer'}: ${invoice.cancellationReason || 'Invoice Cancelled'}`,
                userId,
                openQuantity: qty // returns back to open stock
            });
        } catch (err) {
            console.warn(`[Invoice Restock] Failed for ${item.productName || prodId}:`, err.message);
        }
    }

    invoice.stockDeducted = false;
    await invoice.save();
};

/**
 * Helper: recalculate customer credit balance
 */
const updateCustomerBalance = async (customerId) => {
    const result = await Invoice.aggregate([
        {
            $match: {
                customerId: new mongoose.Types.ObjectId(customerId),
                paymentStatus: { $in: ['unpaid', 'partially_paid', 'overdue'] },
                deletedAt: null,
            },
        },
        {
            $group: {
                _id: null,
                totalBalance: { $sum: '$balanceDue' },
                overdueAmount: {
                    $sum: {
                        $cond: [{ $in: ['$paymentStatus', ['overdue']] }, '$balanceDue', 0],
                    },
                },
            },
        },
    ]);

    const summary = result[0] || { totalBalance: 0, overdueAmount: 0 };

    const customer = await Customer.findById(customerId);
    if (customer) {
        const currentBalance = +summary.totalBalance.toFixed(2);
        const overdueAmount = +summary.overdueAmount.toFixed(2);
        const isOverdue = overdueAmount > 0;
        const availableCredit = Math.max(
            0,
            (customer.paymentTerms?.creditLimit || 0) - currentBalance
        );

        await Customer.updateOne(
            { _id: customerId },
            {
                $set: {
                    'creditStatus.currentBalance': currentBalance,
                    'creditStatus.overdueAmount': overdueAmount,
                    'creditStatus.isOverdue': isOverdue,
                    'creditStatus.availableCredit': availableCredit,
                }
            }
        );
    }
};

/**
 * Saves an invoice advance as a real Payment (payment receipt with its own number),
 * adds it to the bank account when not cash, and sends the receipt SMS.
 * Used when an invoice is created with an advance, and when an edit raises the advance.
 */
const recordInvoiceAdvancePayment = async (invoice, advAmount, req) => {
    const Payment = (await import('../models/Payment.js')).default;
    const advPayment = new Payment({
        direction: 'received',
        customerId: invoice.customerId || undefined,
        amount: advAmount,
        method: req.body.paymentMethod || 'cash',
        paymentDate: new Date(),
        partyName: invoice.vehicleOwner || invoice.customerSnapshot?.name || 'Customer',
        customerPhone: req.body.recipientPhone || invoice.customerPhone || invoice.customerSnapshot?.mobile || invoice.customerSnapshot?.phone || '', // WhatsApp only as last fallback (in smsService)
        vehicleNo: invoice.vehicleNo || '',
        allocations: [{
            documentType: 'invoice',
            documentId: invoice._id,
            documentNumber: invoice.invoiceNumber,
            amount: advAmount,
            docTotal: invoice.grandTotal,
            balanceDue: invoice.balanceDue
        }],
        notes: `Advance payment for Invoice ${invoice.invoiceNumber}`,
        receivedBy: req.user._id,
        createdBy: req.user._id
    });
    await advPayment.save();

    if (req.body.bankAccountId && req.body.paymentMethod !== 'cash') {
        const BankAccount = (await import('../models/BankAccount.js')).default;
        const bankAccount = await BankAccount.findById(req.body.bankAccountId);
        if (bankAccount) {
            bankAccount.balance = +(bankAccount.balance + advAmount).toFixed(2);
            await bankAccount.save();
        }
    }

    // Dispatch Payment Receipt SMS. When the invoice form asks (combineReceiptSms), the receipt link
    // goes in the same SMS as the invoice link (sent from the form's SMS window), so no separate SMS here.
    const combineReceiptSms = req.body.combineReceiptSms === true || req.body.combineReceiptSms === 'true';
    const shouldSendPaySms = !combineReceiptSms && (req.body.sendSms === true || req.body.sendSms === 'true'); // only when the user said yes
    if (shouldSendPaySms) {
        let hostOrigin = req.get('origin') || `${req.protocol}://${req.get('host')}`;
        if (!hostOrigin || hostOrigin.includes('localhost:5000') || hostOrigin.includes(':5000')) {
            hostOrigin = process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',')[0].trim() : 'https://manage.glxgroup.lk';
        }
        if (hostOrigin.includes(',')) hostOrigin = hostOrigin.split(',')[0].trim();

        import('../services/smsService.js').then(({ sendPaymentReceiptSms }) => {
            sendPaymentReceiptSms(advPayment, hostOrigin).catch((err) =>
                console.error('[Invoice Advance Payment Receipt SMS Error]:', err.message)
            );
        }).catch(() => {});
    }
    return advPayment;
};

// Short receipt info sent back to the form so its SMS can include the receipt link
export const receiptSummary = (p) => (p ? { _id: p._id, paymentNumber: p.paymentNumber, publicToken: p.publicToken, amount: p.amount } : null);

/**
 * POST /api/invoices
 * Create manual invoice
 */
export const createInvoice = asyncHandler(async (req, res) => {
    const { customerId, items, dueDate, customerName, customerPhone, ...rest } = req.body;

    let customer = null;
    if (customerId) {
        customer = await Customer.findById(customerId);
    }

    // If no customer by ID, resolve by manual customerName or customerPhone
    if (!customer && (customerName || rest.customerSnapshot?.name)) {
        const cName = (customerName || rest.customerSnapshot?.name || '').trim();
        const cPhone = (customerPhone || rest.customerSnapshot?.contactName || '').trim();

        if (cName) {
            customer = await Customer.findOne({
                $or: [
                    { displayName: new RegExp(`^${cName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
                    { companyName: new RegExp(`^${cName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
                    ...(cPhone ? [{ 'primaryContact.phone': cPhone }] : []),
                ],
                deletedAt: null,
            });

            if (!customer) {
                customer = await Customer.create({
                    displayName: cName,
                    customerType: 'individual',
                    businessType: 'retailer',
                    primaryContact: cPhone ? { name: cName, phone: cPhone, isPrimary: true } : undefined,
                    createdBy: req.user._id,
                });
            }
        }
    }

    if (!customer && !customerName && !rest.customerSnapshot?.name) {
        res.status(400); throw new Error('Customer is required');
    }

    // Auto-calc due date if not provided
    let finalDueDate = dueDate;
    if (!finalDueDate && customer?.paymentTerms?.type === 'credit') {
        const d = new Date(rest.invoiceDate || Date.now());
        d.setDate(d.getDate() + (customer.paymentTerms.creditDays || 0));
        finalDueDate = d;
    }

    if (rest.discountPercent !== undefined) {
        rest.discountPercent = Math.max(0, Math.min(100, Number(rest.discountPercent) || 0));
    }

    const invoice = new Invoice({
        customerId: customer?._id,
        customerSnapshot: {
            name: customer?.displayName || customerName || rest.customerSnapshot?.name || 'Customer',
            code: customer?.customerCode || '',
            taxRegistrationNumber: customer?.taxRegistrationNumber || '',
            contactName: customer?.primaryContact?.phone || customerPhone || customer?.primaryContact?.name || '',
        },
        billingAddress: customer?.billingAddress,
        shippingAddress: customer?.shippingAddresses?.find((a) => a.isDefault) || customer?.billingAddress,
        salesRepId: customer?.assignedSalesRep,
        introducer: rest.introducer || customer?.introducer,
        introducerName: rest.introducerName || customer?.introducerName || '',
        biller: rest.biller || req.user._id,
        billerName: rest.billerName || `${req.user?.firstName || ''} ${req.user?.lastName || ''}`.trim(),
        paymentTerms: {
            type: customer?.paymentTerms?.type || 'cod',
            creditDays: customer?.paymentTerms?.creditDays || 0,
        },
        dueDate: finalDueDate,
        items,
        ...rest,
        createdBy: req.user._id,
    });

    await invoice.save();
    // Warranty typed on this invoice goes into the suggestion list (only when ticked)
    await rememberDocumentWarranty(invoice, req.user?._id);
    await deductStockForInvoice(invoice, req.user._id);
    if (customer?._id) {
        await updateCustomerBalance(customer._id);
    }

    // If an advance payment was recorded on invoice creation
    const advAmount = Number(invoice.advanceAmount || req.body.advanceAmount || 0);
    let advanceReceipt = null;
    if (advAmount > 0) {
        invoice.amountPaid = advAmount;
        invoice.balanceDue = Math.max(0, +(invoice.grandTotal - advAmount).toFixed(2));
        if (invoice.balanceDue === 0 && invoice.grandTotal > 0) {
            invoice.paymentStatus = 'paid';
            invoice.fullyPaidAt = new Date();
        } else {
            invoice.paymentStatus = 'partially_paid';
        }
        invoice.lastPaymentDate = new Date();
        await invoice.save();

        advanceReceipt = receiptSummary(await recordInvoiceAdvancePayment(invoice, advAmount, req));
    }

    if (req.body.sendSms === true && (req.body.recipientPhone || invoice.customerPhone)) {
        let hostOrigin = 'http://localhost:5173';
        if (req.headers.origin) {
            hostOrigin = req.headers.origin;
        } else if (req.headers.referer) {
            try {
                hostOrigin = new URL(req.headers.referer).origin;
            } catch {
                hostOrigin = req.headers.referer;
            }
        } else if (process.env.FRONTEND_URL) {
            hostOrigin = process.env.FRONTEND_URL.split(',')[0].trim();
        }

        const targetPhone = req.body.recipientPhone || invoice.customerPhone;
        sendPublicDocumentSms(invoice, targetPhone, 'invoice', hostOrigin, req.body.customMessage)
            .then(() => console.log(`[Invoice Created SMS] Dispatched to customer for ${invoice.invoiceNumber}`))
            .catch(err => console.error('[Invoice Created SMS Error]:', err.message));
    }

    const populated = await Invoice.findById(invoice._id)
        .populate('customerId', 'displayName customerCode')
        .populate('salesOrderIds', 'orderNumber');

    res.status(201).json({ success: true, data: populated, advanceReceipt });
});

/**
 * POST /api/invoices/from-sales-order
 * Generate an invoice from one or more delivered sales orders
 */
export const createFromSalesOrder = asyncHandler(async (req, res) => {
    const { salesOrderIds, invoiceDate, invoiceType = 'standard', notes } = req.body;

    const orders = await SalesOrder.find({
        _id: { $in: salesOrderIds },
        status: { $in: ['delivered', 'completed'] },
    }).populate('customerId');

    if (orders.length === 0) {
        res.status(400);
        throw new Error('No delivered orders found for the given IDs');
    }

    // Check all orders have a valid customer and belong to the same customer
    const validOrders = orders.filter(o => o.customerId);
    if (validOrders.length !== orders.length) {
        res.status(400);
        throw new Error('Some selected sales orders have missing or invalid customer references');
    }

    const customerIds = [...new Set(validOrders.map((o) => o.customerId._id.toString()))];
    if (customerIds.length > 1) {
        res.status(400);
        throw new Error('All sales orders must belong to the same customer');
    }

    const customer = validOrders[0].customerId;

    // Merge line items from all orders
    const invoiceItems = [];
    validOrders.forEach((order) => {
        order.items.forEach((orderItem) => {
            const qty = orderItem.deliveredQuantity || orderItem.orderedQuantity;
            if (qty <= 0) return;
            invoiceItems.push({
                productId: orderItem.productId,
                productCode: orderItem.productCode,
                productName: orderItem.productName,
                description: orderItem.description,
                quantity: qty,
                unitOfMeasure: orderItem.unitOfMeasure,
                unitPrice: orderItem.unitPrice,
                discountPercent: orderItem.discountPercent,
                taxRate: orderItem.taxRate,
                taxable: orderItem.taxable,
                salesOrderLineId: orderItem._id,
            });
        });
    });

    // Due date from customer terms
    const d = new Date(invoiceDate || Date.now());
    if (customer.paymentTerms?.type === 'credit') {
        d.setDate(d.getDate() + (customer.paymentTerms.creditDays || 0));
    }

    const invoice = new Invoice({
        customerId: customer._id,
        customerSnapshot: {
            name: customer.displayName,
            code: customer.customerCode,
            taxRegistrationNumber: customer.taxRegistrationNumber,
            contactName: customer.primaryContact?.name,
        },
        billingAddress: customer.billingAddress,
        shippingAddress: orders[0].shippingAddress || customer.billingAddress,
        salesOrderIds: orders.map((o) => o._id),
        salesOrderNumbers: orders.map((o) => o.orderNumber),
        invoiceType,
        invoiceDate: invoiceDate || new Date(),
        dueDate: customer.paymentTerms?.type === 'credit' ? d : undefined,
        salesRepId: orders[0].salesRepId,
        paymentTerms: {
            type: customer.paymentTerms?.type || 'cod',
            creditDays: customer.paymentTerms?.creditDays || 0,
        },
        items: invoiceItems,
        notes,
        status: 'approved',
        createdBy: req.user._id,
    });

    await invoice.save();
    await deductStockForInvoice(invoice, req.user._id);

    // Update sales orders to "invoiced" or "completed"
    for (const order of orders) {
        if (order.status === 'delivered') {
            order.status = 'invoiced';
            await order.save();
        }
    }

    await updateCustomerBalance(customer._id);

    const populated = await Invoice.findById(invoice._id)
        .populate('customerId', 'displayName customerCode')
        .populate('salesOrderIds', 'orderNumber');

    res.status(201).json({ success: true, data: populated });
});

const buildFlexibleVehicleRegex = (raw) => {
    const cleaned = String(raw || '').trim();
    const compact = cleaned.replace(/[\s-]+/g, '');
    if (compact.length >= 2) {
        const pattern = compact
            .split('')
            .map((ch) => ch.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&'))
            .join('[\\s-]*');
        return new RegExp(pattern, 'i');
    }
    return new RegExp(cleaned.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i');
};

/**
 * GET /api/invoices
 */
export const getInvoices = asyncHandler(async (req, res) => {
    const {
        search, vehicleNo, customerId, paymentStatus, status, agingBucket, invoiceType,
        startDate, endDate, credit,
        page = 1, limit = 20,
        sortBy = 'invoiceDate', sortOrder = 'desc',
    } = req.query;

    const filter = { deletedAt: null };
    const andConditions = [];

    if (search) {
        const vehicleRegex = buildFlexibleVehicleRegex(search);
        andConditions.push({
            $or: [
                { invoiceNumber: { $regex: search, $options: 'i' } },
                { 'customerSnapshot.name': { $regex: search, $options: 'i' } },
                { 'customerSnapshot.code': { $regex: search, $options: 'i' } },
                { vehicleNo: vehicleRegex },
                { vehicleOwner: { $regex: search, $options: 'i' } },
            ]
        });
    }
    if (vehicleNo && String(vehicleNo).trim()) {
        andConditions.push({ vehicleNo: buildFlexibleVehicleRegex(vehicleNo) });
    }
    if (customerId) filter.customerId = customerId;
    if (invoiceType) {
        if (invoiceType === 'commercial' || invoiceType === 'commercial_only') {
            // Strictly Commercial & Standard invoices only! NEVER include proforma in standard commercial view!
            filter.invoiceType = { $in: ['commercial', 'standard'] };
            filter.invoiceNumber = { $regex: /^(JA\/INV|INV)/i };
        } else if (invoiceType === 'proforma') {
            filter.$or = [
                { invoiceType: 'proforma' },
                { invoiceNumber: { $regex: /^(JA\/PI|PI-|JA\/QT|JA\/EST)/i } }
            ];
        } else {
            filter.invoiceType = invoiceType;
        }
    }
    if (paymentStatus) {
        // Support comma-separated values: "unpaid,partially_paid,overdue"
        const statuses = paymentStatus.split(',').map((s) => s.trim()).filter(Boolean);
        filter.paymentStatus = statuses.length > 1 ? { $in: statuses } : statuses[0];
    }
    if (status) {
        if (status === 'converted') {
            filter.$or = [{ status: 'converted' }, { convertedAs: { $ne: null } }];
        } else {
            filter.status = status;
        }
    }
    if (credit === 'true' || credit === true) {
        // Credit Invoices: only invoices that still have money outstanding
        // (not fully paid, not cancelled, not converted into another document).
        andConditions.push(
            { paymentStatus: { $in: ['unpaid', 'partially_paid', 'overdue'] } },
            { balanceDue: { $gt: 0 } },
            { status: { $nin: ['converted', 'cancelled'] } },
            { $or: [{ convertedAs: null }, { convertedAs: { $exists: false } }] },
        );
    }
    if (agingBucket) filter.agingBucket = agingBucket;
    if (startDate || endDate) {
        const dateFilter = {};
        if (startDate) dateFilter.$gte = new Date(startDate);
        if (endDate) {
            const end = new Date(endDate);
            end.setHours(23, 59, 59, 999);
            dateFilter.$lte = end;
        }
        andConditions.push({
            $or: [
                { invoiceDate: dateFilter },
                { createdAt: dateFilter }
            ]
        });
    }

    if (andConditions.length > 0) {
        filter.$and = andConditions;
    }

    const skip = (Number(page) - 1) * Number(limit);
    const sortObj = { [sortBy]: sortOrder === 'asc' ? 1 : -1 };

    const [invoices, total] = await Promise.all([
        Invoice.find(filter)
            .populate('customerId', 'displayName customerCode primaryContact whatsappNumber phone billingAddress introducer introducerName')
            .populate('introducer', 'firstName lastName callingName employeeCode')
            .populate('biller', 'firstName lastName')
            .populate('salesOrderIds', 'orderNumber')
            .populate('convertedToCommercial', 'invoiceNumber invoiceType grandTotal status')
            .populate('convertedToProforma', 'invoiceNumber invoiceType grandTotal status')
            .populate('convertedFromInvoice', 'invoiceNumber invoiceType grandTotal status')
            .sort(sortObj).skip(skip).limit(Number(limit))
            .lean(),
        Invoice.countDocuments(filter),
    ]);

    res.json({
        success: true,
        count: invoices.length, total,
        page: Number(page), totalPages: Math.ceil(total / Number(limit)),
        data: invoices,
    });
});

/**
 * GET /api/invoices/:id
 */
export const getInvoiceById = asyncHandler(async (req, res) => {
    const invoice = await Invoice.findById(req.params.id)
        .populate('customerId', 'displayName customerCode taxRegistrationNumber primaryContact paymentTerms creditStatus introducer introducerName')
        .populate('introducer', 'firstName lastName callingName employeeCode designation')
        .populate('biller', 'firstName lastName')
        .populate('salesOrderIds', 'orderNumber orderDate')
        .populate('salesRepId', 'firstName lastName')
        .populate('convertedToCommercial', 'invoiceNumber invoiceType grandTotal status')
        .populate('convertedToProforma', 'invoiceNumber invoiceType grandTotal status')
        .populate('convertedFromInvoice', 'invoiceNumber invoiceType grandTotal status')
        .populate('createdBy', 'firstName lastName signature jobTitle')
        .populate('updatedBy', 'firstName lastName username role email')
        .populate('editHistory.editedBy', 'firstName lastName username role email')
        .populate('cancelledBy', 'firstName lastName')
        .lean();
    if (!invoice) { res.status(404); throw new Error('Invoice not found'); }

    if (!invoice.publicToken) {
        const token = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
        await Invoice.updateOne({ _id: invoice._id }, { $set: { publicToken: token } });
        invoice.publicToken = token;
    }
    res.json({ success: true, data: invoice });
});

/**
 * GET /api/invoices/aging/summary
 * Accounts receivable aging summary
 */
export const getAgingSummary = asyncHandler(async (req, res) => {
    const { customerId } = req.query;
    const match = {
        paymentStatus: { $in: ['unpaid', 'partially_paid', 'overdue', 'Unpaid', 'Partially Paid', 'Overdue', 'partially paid'] },
        deletedAt: null,
    };
    if (customerId) match.customerId = new mongoose.Types.ObjectId(customerId);

    const aggregation = await Invoice.aggregate([
        { $match: match },
        {
            $group: {
                _id: '$agingBucket',
                count: { $sum: 1 },
                total: { $sum: '$balanceDue' },
            },
        },
    ]);

    const buckets = { current: 0, '1_30': 0, '31_60': 0, '61_90': 0, '91_plus': 0 };
    const counts = { ...buckets };
    aggregation.forEach((row) => {
        if (row._id in buckets) {
            buckets[row._id] = row.total;
            counts[row._id] = row.count;
        }
    });

    const totalOutstanding = Object.values(buckets).reduce((s, v) => s + v, 0);

    res.json({
        success: true,
        data: { buckets, counts, totalOutstanding },
    });
});

/**
 * PATCH /api/invoices/:id/status
 */
export const changeInvoiceStatus = asyncHandler(async (req, res) => {
    const { status, reason } = req.body;
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) { res.status(404); throw new Error('Invoice not found'); }

    if (!invoice.publicToken) {
        const token = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
        await Invoice.updateOne({ _id: invoice._id }, { $set: { publicToken: token } });
        invoice.publicToken = token;
    }

    const allowed = {
        draft: ['approved', 'cancelled'],
        approved: ['sent', 'cancelled'],
        sent: ['viewed', 'cancelled'],
        viewed: ['cancelled'],
        paid: ['void'],
    };

    if (!allowed[invoice.status]?.includes(status)) {
        res.status(400);
        throw new Error(`Cannot change status from '${invoice.status}' to '${status}'`);
    }

    invoice.status = status;
    invoice.updatedBy = req.user._id;

    if (['approved', 'sent', 'viewed', 'paid'].includes(status)) {
        await deductStockForInvoice(invoice, req.user._id);
    }

    if (status === 'sent') invoice.sentAt = new Date();
    if (status === 'cancelled') {
        invoice.cancelledBy = req.user._id;
        invoice.cancelledAt = new Date();
        invoice.cancellationReason = reason;
        invoice.paymentStatus = 'cancelled';
        await restockStockForInvoice(invoice, req.user._id);
    }

    await invoice.save();
    await updateCustomerBalance(invoice.customerId);

    res.json({ success: true, data: invoice });
});

/**
 * PUT /api/invoices/:id
 * Update invoice - ADMIN ONLY
 */
export const updateInvoice = asyncHandler(async (req, res) => {
    if (req.user.role !== 'admin') {
        res.status(403);
        throw new Error('Only administrators are authorized to edit invoices');
    }

    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) {
        res.status(404);
        throw new Error('Invoice not found');
    }

    const {
        customerId, items, dueDate, customerName, customerPhone,
        invoiceDate, invoiceType, notes, remarks,
        conditionOfPayments, completionOfWork, validityQuotation, warrantyCondition,
        vehicleNo, vehicleModel, insuranceCompany, vehicleOwner, jobCaption,
        salesRep, branch, numberPlateImage, lorryBodyImage, photos,
        bodyDimensions, specifications, warrantyInfo,
        advancePercentage, advanceAmount, showAdvanceOnInvoice,
        discountPercent, shippingCost, otherCharges,
    } = req.body;

    // Handle customer change / customer detail edits
    const previousCustomerId = invoice.customerId ? String(invoice.customerId) : null;
    const pick = (key) => (req.body[key] !== undefined ? String(req.body[key] ?? '').trim() : undefined);
    const newPhone = pick('customerPhone');
    const newEmail = pick('customerEmail');
    const newAddress = pick('customerAddress');
    const newWhatsapp = pick('whatsappNum');
    const newVat = pick('vatNumber');
    const newBr = pick('brNumber');
    const newIdNo = pick('idNumber');
    const cleanName = (customerName || '').trim();

    let customer = null;
    if (customerId) {
        customer = await Customer.findById(customerId);
    }
    // Customer was switched to a manually typed (direct) name: link it to a matching
    // customer record, or register one, the same way invoice creation does.
    if (!customer && cleanName) {
        const escaped = cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        customer = await Customer.findOne({
            $or: [
                { displayName: new RegExp(`^${escaped}$`, 'i') },
                { companyName: new RegExp(`^${escaped}$`, 'i') },
            ],
            deletedAt: null,
        });
        if (!customer) {
            customer = await Customer.create({
                displayName: cleanName,
                customerType: 'individual',
                businessType: 'retailer',
                primaryContact: newPhone ? { name: cleanName, phone: newPhone, isPrimary: true } : undefined,
                createdBy: req.user._id,
            });
        }
    }

    if (customer) {
        invoice.customerId = customer._id;
        const prevSnap = invoice.customerSnapshot?.toObject ? invoice.customerSnapshot.toObject() : (invoice.customerSnapshot || {});
        invoice.customerSnapshot = {
            ...prevSnap,
            name: cleanName || customer.displayName || prevSnap.name,
            code: customer.customerCode || '',
            taxRegistrationNumber: newVat !== undefined ? newVat : (customer.taxRegistrationNumber || ''),
            contactName: newPhone || customer.primaryContact?.phone || customer.primaryContact?.name || '',
            ...(newVat !== undefined ? { vatNumber: newVat } : {}),
            ...(newBr !== undefined ? { brNumber: newBr } : {}),
            ...(newIdNo !== undefined ? { idNumber: newIdNo } : {}),
            ...(newWhatsapp !== undefined ? { whatsappNum: newWhatsapp } : {}),
            ...(salesRep !== undefined ? { salesRep } : {}),
        };
        if (String(customer._id) !== previousCustomerId) {
            invoice.billingAddress = customer.billingAddress;
        }
    } else if (cleanName) {
        invoice.customerSnapshot = {
            ...invoice.customerSnapshot,
            name: cleanName,
            contactName: customerPhone || invoice.customerSnapshot?.contactName,
        };
    }

    // Typed address overrides the stored billing address line
    if (newAddress !== undefined) {
        const prevAddr = invoice.billingAddress?.toObject ? invoice.billingAddress.toObject() : (invoice.billingAddress || {});
        invoice.billingAddress = { ...prevAddr, line1: newAddress };
    }
    if (newVat !== undefined) invoice.vatNumber = newVat;
    if (newBr !== undefined) invoice.brNumber = newBr;
    if (newIdNo !== undefined) invoice.idNumber = newIdNo;
    if (newWhatsapp !== undefined) invoice.whatsappNum = newWhatsapp;
    // customerPhone / customerEmail / customerAddress are kept on the document when the schema allows it
    if (newPhone !== undefined && invoice.schema.path('customerPhone')) invoice.customerPhone = newPhone;
    if (newEmail !== undefined && invoice.schema.path('customerEmail')) invoice.customerEmail = newEmail;
    if (newAddress !== undefined && invoice.schema.path('customerAddress')) invoice.customerAddress = newAddress;

    if (items && Array.isArray(items)) {
        invoice.items = items.map(item => ({
            productId: item.productId || item.product || undefined,
            productCode: item.productCode,
            productName: item.productName || item.name,
            productTranslation: item.productTranslation,
            description: item.description,
            quantity: Number(item.quantity) || 1,
            unitOfMeasure: item.unitOfMeasure || 'pcs',
            unitPrice: Number(item.unitPrice) || 0,
            discount: Number(item.unitPrice) < 0 ? 0 : Math.max(0, Number(item.discount) || 0),
            taxRate: Number(item.unitPrice) < 0 ? 0 : (Number(item.taxRate) || 0),
            taxable: Number(item.unitPrice) < 0 ? false : (item.taxable !== false),
        }));
    }

    if (invoiceDate) invoice.invoiceDate = invoiceDate;
    if (dueDate) invoice.dueDate = dueDate;
    if (invoiceType) invoice.invoiceType = invoiceType;
    if (notes !== undefined) invoice.notes = notes;
    if (remarks !== undefined) invoice.remarks = remarks;
    if (conditionOfPayments !== undefined) invoice.conditionOfPayments = conditionOfPayments;
    if (completionOfWork !== undefined) invoice.completionOfWork = completionOfWork;
    if (validityQuotation !== undefined) invoice.validityQuotation = validityQuotation;
    if (warrantyCondition !== undefined) invoice.warrantyCondition = warrantyCondition;
    if (req.body.showWarranty !== undefined && req.body.showWarranty !== null) invoice.showWarranty = req.body.showWarranty === true || req.body.showWarranty === 'true';
    if (vehicleNo !== undefined) invoice.vehicleNo = vehicleNo;
    if (vehicleModel !== undefined) invoice.vehicleModel = vehicleModel;
    if (insuranceCompany !== undefined) invoice.insuranceCompany = insuranceCompany;
    if (vehicleOwner !== undefined) invoice.vehicleOwner = vehicleOwner;
    if (jobCaption !== undefined) invoice.jobCaption = jobCaption;
    if (salesRep !== undefined) invoice.salesRep = salesRep;
    if (branch !== undefined) invoice.branch = branch;
    if (numberPlateImage !== undefined) invoice.numberPlateImage = numberPlateImage;
    if (lorryBodyImage !== undefined) invoice.lorryBodyImage = lorryBodyImage;
    if (photos !== undefined) invoice.photos = photos;
    if (bodyDimensions !== undefined) invoice.bodyDimensions = bodyDimensions;
    if (specifications !== undefined) invoice.specifications = specifications;
    if (warrantyInfo !== undefined) invoice.warrantyInfo = warrantyInfo;
    if (advancePercentage !== undefined) invoice.advancePercentage = Number(advancePercentage) || 0;
    // An advance raised on edit is saved as a payment receipt after the invoice is saved (see below),
    // so the advance field only changes here when it goes down.
    const previousAdvance = Number(invoice.advanceAmount || 0);
    let advanceIncrease = 0;
    if (advanceAmount !== undefined) {
        const requestedAdvance = Math.max(0, Number(advanceAmount) || 0);
        if (requestedAdvance > previousAdvance + 0.009) {
            advanceIncrease = +(requestedAdvance - previousAdvance).toFixed(2);
        } else {
            invoice.advanceAmount = requestedAdvance;
        }
    }
    if (showAdvanceOnInvoice !== undefined) invoice.showAdvanceOnInvoice = Boolean(showAdvanceOnInvoice);
    if (discountPercent !== undefined) invoice.discountPercent = Number(discountPercent) || 0;
    if (shippingCost !== undefined) invoice.shippingCost = Number(shippingCost) || 0;
    if (otherCharges !== undefined) invoice.otherCharges = Number(otherCharges) || 0;

    // Track edit count & edit history in sequence
    const currentEditCount = (invoice.editCount || 0) + 1;
    invoice.editCount = currentEditCount;

    if (!Array.isArray(invoice.editHistory)) {
        invoice.editHistory = [];
    }
    invoice.editHistory.push({
        editNumber: currentEditCount,
        editedAt: new Date(),
        editedBy: req.user._id,
        editedByName: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || req.user.username || 'Admin',
        userRole: req.user.role || 'admin',
        notes: req.body.editReason || req.body.notes || '',
    });

    invoice.updatedBy = req.user._id;

    await invoice.save();
    // Warranty typed on this invoice goes into the suggestion list (only when ticked)
    if (warrantyCondition !== undefined || req.body.showWarranty !== undefined) {
        await rememberDocumentWarranty(invoice, req.user?._id);
    }

    // New/extra advance entered while editing: record it as a payment receipt (never more than what is still owed)
    let advanceReceipt = null;
    if (advanceIncrease > 0) {
        const outstanding = Math.max(0, +(Number(invoice.grandTotal || 0) - Number(invoice.amountPaid || 0)).toFixed(2));
        const advPay = Math.min(advanceIncrease, outstanding);
        if (advPay > 0) {
            invoice.amountPaid = +(Number(invoice.amountPaid || 0) + advPay).toFixed(2);
            invoice.advanceAmount = +(previousAdvance + advPay).toFixed(2);
            invoice.balanceDue = Math.max(0, +(Number(invoice.grandTotal || 0) - invoice.amountPaid).toFixed(2));
            invoice.paymentStatus = invoice.balanceDue === 0 && invoice.grandTotal > 0 ? 'paid' : 'partially_paid';
            if (invoice.paymentStatus === 'paid') invoice.fullyPaidAt = new Date();
            invoice.lastPaymentDate = new Date();
            await invoice.save();
            advanceReceipt = receiptSummary(await recordInvoiceAdvancePayment(invoice, advPay, req));
        }
    }

    if (invoice.customerId) {
        await updateCustomerBalance(invoice.customerId);
    }
    // Customer was changed: the old customer's outstanding balance must drop this invoice
    if (previousCustomerId && String(invoice.customerId || '') !== previousCustomerId) {
        await updateCustomerBalance(previousCustomerId);
    }

    createAuditLog({
        action: 'update',
        module: 'finance',
        documentId: invoice._id,
        description: `Admin updated invoice ${invoice.invoiceNumber} (Edit #${currentEditCount})`,
        req
    });

    // Send SMS to customer with public view link upon invoice update only if explicitly approved
    if (req.body.sendSms === true && (req.body.recipientPhone || invoice.customerPhone)) {
        let hostOrigin = 'http://localhost:5173';
        if (req.headers.origin) {
            hostOrigin = req.headers.origin;
        } else if (req.headers.referer) {
            try {
                hostOrigin = new URL(req.headers.referer).origin;
            } catch {
                hostOrigin = req.headers.referer;
            }
        } else if (process.env.FRONTEND_URL) {
            hostOrigin = process.env.FRONTEND_URL.split(',')[0].trim();
        }

        const targetPhone = req.body.recipientPhone || invoice.customerPhone;
        sendPublicDocumentSms(invoice, targetPhone, 'invoice', hostOrigin, req.body.customMessage)
            .then(() => console.log(`[Invoice Confirmed Update SMS] Dispatched to customer for ${invoice.invoiceNumber}`))
            .catch(err => console.error('[Invoice Update SMS Error]:', err.message));
    }

    const populated = await Invoice.findById(invoice._id)
        .populate('customerId', 'displayName customerCode')
        .populate('salesOrderIds', 'orderNumber')
        .populate('editHistory.editedBy', 'firstName lastName username role email')
        .populate('updatedBy', 'firstName lastName username role email');

    res.json({ success: true, data: populated, advanceReceipt });
});

/**
 * DELETE /api/invoices/:id
 */
export const deleteInvoice = asyncHandler(async (req, res) => {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) { res.status(404); throw new Error('Invoice not found'); }

    if (!invoice.publicToken) {
        const token = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
        await Invoice.updateOne({ _id: invoice._id }, { $set: { publicToken: token } });
        invoice.publicToken = token;
    }
    if (invoice.status !== 'draft') {
        res.status(400); throw new Error('Only draft invoices can be deleted');
    }
    invoice.deletedAt = new Date();
    await invoice.save();
    res.json({ success: true, message: 'Draft invoice deleted' });
});

// Exported for use by payments module
/**
 * POST /api/invoices/:id/convert-proforma
 * POST /api/invoices/:id/convert-to-commercial
 * Convert a Proforma invoice into a separate Commercial invoice and deduct stock.
 * The original Proforma is kept in the system with its original number and marked as converted.
 */
export const convertProformaToCommercial = asyncHandler(async (req, res) => {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) {
        res.status(404);
        throw new Error('Invoice not found');
    }

    if (invoice.invoiceType !== 'proforma' && !invoice.invoiceNumber?.startsWith('PI')) {
        res.status(400);
        throw new Error('Only Proforma Invoices can be converted to Commercial Invoices');
    }

    // Idempotency check: if already converted and linked commercial invoice exists
    if (invoice.status === 'converted' && invoice.convertedToCommercial) {
        const existingCommercial = await Invoice.findById(invoice.convertedToCommercial);
        if (existingCommercial) {
            return res.json({
                success: true,
                message: `Proforma Invoice already converted to Commercial Invoice (${existingCommercial.invoiceNumber}).`,
                data: existingCommercial
            });
        }
    }

    // Generate official standard commercial invoice number (JA/INV/xxxxx)
    let seq = await getNextSequence('invoice');
    let seqFormatted = String(seq).padStart(5, '0');
    let candidate = `JA/INV/${seqFormatted}`;
    while (await Invoice.findOne({ invoiceNumber: candidate })) {
        seq = await getNextSequence('invoice');
        seqFormatted = String(seq).padStart(5, '0');
        candidate = `JA/INV/${seqFormatted}`;
    }

    // Create a new separate Commercial Invoice document preserving all details
    const commercialInvoice = new Invoice({
        invoiceNumber: candidate,
        invoiceType: 'standard',
        customerId: invoice.customerId,
        customerSnapshot: invoice.customerSnapshot,
        billingAddress: invoice.billingAddress,
        shippingAddress: invoice.shippingAddress,
        currency: invoice.currency || 'LKR',
        salesRepId: invoice.salesRepId,
        salesRep: invoice.salesRep,

        insuranceCompany: invoice.insuranceCompany || '',
        vehicleOwner: invoice.vehicleOwner || '',
        vehicleNo: invoice.vehicleNo || '',
        vehicleModel: invoice.vehicleModel || '',
        jobCaption: invoice.jobCaption || '',
        vatNumber: invoice.vatNumber || '',
        brNumber: invoice.brNumber || '',
        idNumber: invoice.idNumber || '',
        whatsappNum: invoice.whatsappNum || '',
        customerPhone: invoice.customerPhone || '',
        customerEmail: invoice.customerEmail || '',
        customerAddress: invoice.customerAddress || '',
        introducer: invoice.introducer,
        introducerName: invoice.introducerName || '',
        biller: invoice.biller || req.user._id,
        billerName: invoice.billerName || req.user?.firstName || '',
        branch: invoice.branch || 'JA-ELA',

        numberPlateImage: invoice.numberPlateImage || '',
        lorryBodyImage: invoice.lorryBodyImage || '',
        photos: Array.isArray(invoice.photos) ? invoice.photos : [],

        bodyDimensions: invoice.bodyDimensions,
        specifications: invoice.specifications,
        warrantyInfo: invoice.warrantyInfo,
        paymentConditions: invoice.paymentConditions,
        conditionOfPayments: invoice.conditionOfPayments,
        completionOfWork: invoice.completionOfWork,
        validityQuotation: invoice.validityQuotation,
        warrantyCondition: invoice.warrantyCondition,
        showWarranty: invoice.showWarranty,
        remarks: invoice.remarks,
        notes: invoice.notes ? `${invoice.notes}\nConverted from Proforma ${invoice.invoiceNumber}` : `Converted from Proforma ${invoice.invoiceNumber}`,

        invoiceDate: new Date(),
        dueDate: invoice.dueDate || new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
        items: (invoice.items || []).map(item => ({
            lineNumber: item.lineNumber,
            productId: item.productId,
            productName: item.productName,
            productTranslation: item.productTranslation,
            description: item.description,
            quantity: item.quantity,
            unitOfMeasure: item.unitOfMeasure,
            unitPrice: item.unitPrice,
            discount: item.discount,
            discountPercent: item.discountPercent,
            discountAmount: item.discountAmount,
            taxRate: item.taxRate,
            taxAmount: item.taxAmount,
            taxable: item.taxable,
            lineSubtotal: item.lineSubtotal,
            lineTotal: item.lineTotal,
            notes: item.notes
        })),
        subtotal: invoice.subtotal,
        totalDiscount: invoice.totalDiscount,
        totalTax: invoice.totalTax,
        shippingCost: invoice.shippingCost,
        otherCharges: invoice.otherCharges,
        grandTotal: invoice.grandTotal,
        paymentTerms: invoice.paymentTerms,

        advancePercentage: invoice.advancePercentage || 0,
        advanceAmount: invoice.advanceAmount || 0,
        showAdvanceOnInvoice: invoice.showAdvanceOnInvoice || false,
        amountPaid: invoice.amountPaid || 0,
        balanceDue: invoice.balanceDue !== undefined ? invoice.balanceDue : invoice.grandTotal,
        paymentStatus: invoice.paymentStatus || 'unpaid',

        status: 'approved',
        sourceDocumentType: 'proforma',
        sourceDocumentId: invoice._id,
        sourceDocumentCode: invoice.invoiceNumber,

        convertedFromInvoice: invoice._id,
        convertedFromInvoiceNumber: invoice.invoiceNumber,
        convertedAs: 'commercial',
        convertedAt: new Date(),
        convertedBy: req.user._id,
        createdBy: req.user._id
    });

    await commercialInvoice.save();
    await deductStockForInvoice(commercialInvoice, req.user._id);

    // Keep original proforma intact, mark status as converted with reference to the new invoice
    invoice.status = 'converted';
    invoice.convertedToCommercial = commercialInvoice._id;
    invoice.convertedToDocNumber = commercialInvoice.invoiceNumber;
    invoice.convertedAs = 'commercial';
    invoice.convertedAt = new Date();
    invoice.convertedBy = req.user._id;
    await invoice.save();

    createAuditLog({
        action: 'convert',
        module: 'invoices',
        targetId: invoice._id,
        targetModel: 'Invoice',
        userId: req.user._id,
        notes: `Converted Proforma Invoice ${invoice.invoiceNumber} to Commercial Invoice ${commercialInvoice.invoiceNumber}`,
    });

    createAuditLog({
        action: 'create',
        module: 'invoices',
        targetId: commercialInvoice._id,
        targetModel: 'Invoice',
        userId: req.user._id,
        notes: `Created Commercial Invoice ${commercialInvoice.invoiceNumber} from Proforma Invoice ${invoice.invoiceNumber}`,
    });

    res.json({
        success: true,
        data: commercialInvoice,
        proforma: invoice,
        message: `Successfully converted Proforma Invoice (${invoice.invoiceNumber}) to Commercial Invoice (${commercialInvoice.invoiceNumber}) and deducted inventory.`
    });
});

/**
 * POST /api/invoices/:id/convert-to-proforma
 * Convert Commercial / Standard invoice into a separate Proforma invoice.
 * The original Commercial invoice is kept in the system with its original number and marked as converted.
 */
export const convertInvoiceToProforma = asyncHandler(async (req, res) => {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) {
        res.status(404);
        throw new Error('Invoice not found');
    }

    // Idempotency check: if already converted and linked proforma exists
    if (invoice.status === 'converted' && invoice.convertedToProforma) {
        const existingPI = await Invoice.findById(invoice.convertedToProforma);
        if (existingPI) {
            return res.json({
                success: true,
                message: `Invoice already converted to Proforma Invoice (${existingPI.invoiceNumber}).`,
                data: existingPI
            });
        }
    }

    // Generate unique standard Proforma number (JA/PI/xxxxx)
    let seq = await getNextSequence('proforma_invoice');
    let piNumber = `JA/PI/${String(seq).padStart(5, '0')}`;
    while (await Invoice.findOne({ invoiceNumber: piNumber })) {
        seq = await getNextSequence('proforma_invoice');
        piNumber = `JA/PI/${String(seq).padStart(5, '0')}`;
    }

    // Create a new separate Proforma Invoice document preserving all details
    const proformaInvoice = new Invoice({
        invoiceNumber: piNumber,
        proformaNumber: piNumber,
        invoiceType: 'proforma',
        customerId: invoice.customerId,
        customerSnapshot: invoice.customerSnapshot,
        billingAddress: invoice.billingAddress,
        shippingAddress: invoice.shippingAddress,
        currency: invoice.currency || 'LKR',
        salesRepId: invoice.salesRepId,
        salesRep: invoice.salesRep,

        insuranceCompany: invoice.insuranceCompany || '',
        vehicleOwner: invoice.vehicleOwner || '',
        vehicleNo: invoice.vehicleNo || '',
        vehicleModel: invoice.vehicleModel || '',
        jobCaption: invoice.jobCaption || '',
        vatNumber: invoice.vatNumber || '',
        brNumber: invoice.brNumber || '',
        idNumber: invoice.idNumber || '',
        whatsappNum: invoice.whatsappNum || '',
        customerPhone: invoice.customerPhone || '',
        customerEmail: invoice.customerEmail || '',
        customerAddress: invoice.customerAddress || '',
        introducer: invoice.introducer,
        introducerName: invoice.introducerName || '',
        biller: invoice.biller || req.user._id,
        billerName: invoice.billerName || req.user?.firstName || '',
        branch: invoice.branch || 'JA-ELA',

        numberPlateImage: invoice.numberPlateImage || '',
        lorryBodyImage: invoice.lorryBodyImage || '',
        photos: Array.isArray(invoice.photos) ? invoice.photos : [],

        bodyDimensions: invoice.bodyDimensions,
        specifications: invoice.specifications,
        warrantyInfo: invoice.warrantyInfo,
        paymentConditions: invoice.paymentConditions,
        conditionOfPayments: invoice.conditionOfPayments,
        completionOfWork: invoice.completionOfWork,
        validityQuotation: invoice.validityQuotation,
        warrantyCondition: invoice.warrantyCondition,
        showWarranty: invoice.showWarranty,
        remarks: invoice.remarks,
        notes: invoice.notes ? `${invoice.notes}\nConverted from Invoice ${invoice.invoiceNumber}` : `Converted from Invoice ${invoice.invoiceNumber}`,

        invoiceDate: new Date(),
        dueDate: invoice.dueDate || new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
        items: (invoice.items || []).map(item => ({
            lineNumber: item.lineNumber,
            productId: item.productId,
            productName: item.productName,
            productTranslation: item.productTranslation,
            description: item.description,
            quantity: item.quantity,
            unitOfMeasure: item.unitOfMeasure,
            unitPrice: item.unitPrice,
            discount: item.discount,
            discountPercent: item.discountPercent,
            discountAmount: item.discountAmount,
            taxRate: item.taxRate,
            taxAmount: item.taxAmount,
            taxable: item.taxable,
            lineSubtotal: item.lineSubtotal,
            lineTotal: item.lineTotal,
            notes: item.notes
        })),
        subtotal: invoice.subtotal,
        totalDiscount: invoice.totalDiscount,
        totalTax: invoice.totalTax,
        shippingCost: invoice.shippingCost,
        otherCharges: invoice.otherCharges,
        grandTotal: invoice.grandTotal,
        paymentTerms: invoice.paymentTerms,

        advancePercentage: invoice.advancePercentage || 0,
        advanceAmount: invoice.advanceAmount || 0,
        showAdvanceOnInvoice: invoice.showAdvanceOnInvoice || false,
        amountPaid: invoice.amountPaid || 0,
        balanceDue: invoice.balanceDue !== undefined ? invoice.balanceDue : invoice.grandTotal,
        paymentStatus: invoice.paymentStatus || 'unpaid',

        status: 'approved',
        sourceDocumentType: 'invoice',
        sourceDocumentId: invoice._id,
        sourceDocumentCode: invoice.invoiceNumber,

        convertedFromInvoice: invoice._id,
        convertedFromInvoiceNumber: invoice.invoiceNumber,
        convertedAs: 'proforma',
        convertedAt: new Date(),
        convertedBy: req.user._id,
        createdBy: req.user._id
    });

    await proformaInvoice.save();

    // Keep original normal invoice intact, mark status as converted with reference to the new Proforma invoice
    invoice.status = 'converted';
    invoice.convertedToProforma = proformaInvoice._id;
    invoice.convertedToDocNumber = proformaInvoice.invoiceNumber;
    invoice.convertedAs = 'proforma';
    invoice.convertedAt = new Date();
    invoice.convertedBy = req.user._id;
    await invoice.save();

    createAuditLog({
        action: 'convert',
        module: 'invoices',
        targetId: invoice._id,
        targetModel: 'Invoice',
        userId: req.user._id,
        notes: `Converted Invoice ${invoice.invoiceNumber} to Proforma Invoice ${proformaInvoice.invoiceNumber}`,
    });

    createAuditLog({
        action: 'create',
        module: 'invoices',
        targetId: proformaInvoice._id,
        targetModel: 'Invoice',
        userId: req.user._id,
        notes: `Created Proforma Invoice ${proformaInvoice.invoiceNumber} from Invoice ${invoice.invoiceNumber}`,
    });

    res.json({
        success: true,
        data: proformaInvoice,
        originalInvoice: invoice,
        message: `Successfully converted Invoice (${invoice.invoiceNumber}) to Proforma Invoice (${proformaInvoice.invoiceNumber}).`
    });
});

/**
 * POST /api/invoices/:id/convert-to-project
 * Convert any Invoice (Commercial or Proforma) into a Project
 */
export const convertInvoiceToProject = asyncHandler(async (req, res) => {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) {
        res.status(404);
        throw new Error('Invoice not found');
    }

    if (invoice.convertedProjectId) {
        const Project = mongoose.model('Project');
        const existingProject = await Project.findById(invoice.convertedProjectId);
        if (existingProject) {
            return res.json({ success: true, message: 'Already converted', data: existingProject });
        }
    }

    const { yard, assignedEmployees, details } = req.body;
    const Project = mongoose.model('Project');

    const project = new Project({
        name: `${invoice.customerSnapshot?.name || invoice.vehicleOwner || 'Customer'} - ${invoice.vehicleNo || invoice.invoiceNumber}`,
        customer: invoice.customerId || undefined,
        invoiceId: invoice._id,
        yard: yard || '',
        details: details || invoice.jobCaption || '',
        assignedEmployees: assignedEmployees || [],
        quotedPrice: invoice.grandTotal || 0,
        createdBy: req.user._id
    });

    // Handle walk-in if no customer
    if (!project.customer) {
        const Customer = mongoose.model('Customer');
        let walkInCustomer = await Customer.findOne({ displayName: 'Walk-in Customer' });
        if (!walkInCustomer) {
            walkInCustomer = new Customer({
                displayName: 'Walk-in Customer',
                legalName: 'Walk-in Customer',
                status: 'active',
                paymentTerms: { type: 'cod', creditDays: 0, creditLimit: 0 }
            });
            await walkInCustomer.save();
        }
        project.customer = walkInCustomer._id;
    }

    await project.save();

    // Handle advance payment if provided
    if (req.body.advancePaymentAmount && Number(req.body.advancePaymentAmount) > 0) {
        const advanceAmount = Number(req.body.advancePaymentAmount);

        const advanceInvoice = new Invoice({
            invoiceType: 'commercial',
            sourceDocumentType: 'direct',
            sourceDocumentId: project._id,
            sourceDocumentCode: project.projectNumber,
            vehicleOwner: invoice.vehicleOwner || '',
            vehicleNo: invoice.vehicleNo || '',
            customerId: project.customer,
            customerSnapshot: invoice.customerSnapshot || { name: 'Customer' },
            invoiceDate: new Date(),
            items: [{
                lineNumber: 1,
                productName: `Advance Payment - ${project.projectNumber}`,
                description: `Advance payment for project ${project.projectNumber}`,
                quantity: 1,
                unitPrice: advanceAmount,
                lineSubtotal: advanceAmount,
                lineTotal: advanceAmount
            }],
            subtotal: advanceAmount,
            grandTotal: advanceAmount,
            amountPaid: advanceAmount,
            balanceDue: 0,
            status: 'approved',
            paymentStatus: 'paid',
            notes: `Advance payment for project ${project.projectNumber}`,
            createdBy: req.user._id
        });
        await advanceInvoice.save();

        if (req.body.bankAccountId && req.body.paymentMethod !== 'cash') {
            const BankAccount = mongoose.model('BankAccount');
            const bankAccount = await BankAccount.findById(req.body.bankAccountId);
            if (bankAccount) {
                bankAccount.balance = +(bankAccount.balance + advanceAmount).toFixed(2);
                await bankAccount.save();
            }
        }
    }

    await Invoice.updateOne(
        { _id: invoice._id },
        { $set: { convertedProjectId: project._id, convertedAs: 'project', convertedToDocNumber: project.projectNumber } }
    );

    res.status(201).json({ success: true, message: 'Converted Invoice to Project successfully', data: project });
});

/**
 * POST /api/invoices/:id/revert-conversion
 * Revert an invoice back to Quotation/Draft format requiring Admin Password
 */
export const revertInvoiceConversion = asyncHandler(async (req, res) => {
    const { adminPassword } = req.body;
    if (!adminPassword) {
        res.status(400);
        throw new Error('Admin password is required to revert conversion');
    }

    const { default: User } = await import('../models/User.js');
    let authorized = false;

    if (req.user) {
        const currentUser = await User.findById(req.user._id).select('+password');
        if (currentUser && currentUser.password) {
            const isMatch = await currentUser.matchPassword(adminPassword);
            if (isMatch && ['admin', 'superadmin', 'manager'].includes(currentUser.role)) {
                authorized = true;
            }
        }
    }

    if (!authorized) {
        const adminUsers = await User.find({ role: { $in: ['admin', 'superadmin'] }, isActive: true }).select('+password');
        for (const admin of adminUsers) {
            if (admin.password && (await admin.matchPassword(adminPassword))) {
                authorized = true;
                break;
            }
        }
    }

    if (!authorized) {
        res.status(401);
        throw new Error('Invalid Admin Password. Action unauthorized.');
    }

    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) {
        res.status(404);
        throw new Error('Invoice not found');
    }

    const { default: Quotation } = await import('../models/Quotation.js');

    let quotation = null;

    if (invoice.sourceDocumentId && invoice.sourceDocumentType === 'quotation') {
        quotation = await Quotation.findById(invoice.sourceDocumentId);
        if (quotation) {
            quotation.status = 'draft';
            quotation.convertedInvoiceId = undefined;
            await quotation.save();
        }
    }

    if (!quotation) {
        quotation = new Quotation({
            documentType: 'quotation',
            status: 'draft',
            customerName: invoice.customerSnapshot?.name || invoice.vehicleOwner || 'Customer',
            customerPhone: invoice.customerSnapshot?.contactName || '',
            customerEmail: invoice.customerSnapshot?.code || '',
            vehicleNo: invoice.vehicleNo || '',
            vehicleModel: invoice.vehicleModel || '',
            insuranceCompany: invoice.insuranceCompany || '',
            jobCaption: invoice.jobCaption || '',
            items: (invoice.items || []).map(i => ({
                productName: i.productName,
                description: i.description,
                quantity: i.quantity,
                unitPrice: i.unitPrice,
                subtotal: i.lineTotal
            })),
            totalAmount: invoice.subtotal || invoice.grandTotal,
            grandTotal: invoice.grandTotal,
            notes: invoice.notes,
            createdBy: req.user._id
        });
        await quotation.save();
    }

    await restockStockForInvoice(invoice, req.user._id);
    invoice.deletedAt = new Date();
    invoice.status = 'cancelled';
    invoice.cancellationReason = `Reverted to Quotation Draft by Admin (${req.user?.firstName || 'Admin'})`;
    await invoice.save();

    res.json({
        success: true,
        message: 'Successfully reverted Invoice back to Quotation Draft format!',
        data: quotation
    });
});

export { updateCustomerBalance };