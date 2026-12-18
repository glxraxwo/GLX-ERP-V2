import mongoose from 'mongoose';
import { backupDocumentAsPdf, sendPublicDocumentSms, sendDocumentUpdateSms } from '../services/smsService.js';
import asyncHandler from 'express-async-handler';
import Quotation from '../models/Quotation.js';
import { createAuditLog } from '../utils/auditLogger.js';
import { rememberDocumentWarranty } from '../utils/warrantyOptions.js';

/**
 * @desc    Create a quotation from an inquiry
 * @route   POST /api/quotations
 * @access  Private
 */
export const createQuotation = asyncHandler(async (req, res) => {
    if (req.body.customerId === '') delete req.body.customerId;

    if (Array.isArray(req.body.items)) {
        req.body.items = req.body.items.map(item => {
            if (!item.product || item.product === '') {
                delete item.product;
            }
            return item;
        });
    }

    // Auto-register unregistered customer if customerName is provided but customerId is not
    if (!req.body.customerId && req.body.customerName) {
        const { default: Customer } = await import('../models/Customer.js');
        let customer = await Customer.findOne({
            displayName: { $regex: new RegExp('^' + req.body.customerName.trim() + '$', 'i') }
        });
        if (!customer) {
            customer = new Customer({
                displayName: req.body.customerName.trim(),
                companyName: req.body.customerName.trim(),
                primaryContact: {
                    email: req.body.customerEmail || undefined,
                    phone: req.body.customerPhone || undefined
                },
                billingAddress: req.body.customerAddress ? {
                    line1: req.body.customerAddress,
                    city: '',
                    country: 'Sri Lanka'
                } : undefined,
                status: 'active',
                createdBy: req.user._id
            });
            await customer.save();
        }
        req.body.customerId = customer._id;
    }

    if (!req.body.biller) req.body.biller = req.user._id;
    if (!req.body.billerName && req.user) {
        req.body.billerName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim();
    }

    const quotation = await Quotation.create({
        ...req.body,
        createdBy: req.user._id,
        version: 1
    });

    // Warranty typed on this quotation/estimate goes into the suggestion list (only when ticked)
    await rememberDocumentWarranty(quotation, req.user?._id);

    createAuditLog({
        action: 'create',
        module: 'crm',
        documentId: quotation._id,
        documentCode: quotation.quoteNumber,
        description: `Generated quotation ${quotation.quoteNumber}`,
        req
    });

    // Advance entered in the quotation/estimate form when creating: save it as a payment receipt.
    // Only when the form asks (recordAdvancePayment), so copies/other callers never make receipts.
    // quotation.advanceAmount already counts it (payments made later add to it), so it is not added again.
    let advanceReceipt = null;
    const createAdvance = Number(quotation.advanceAmount || 0);
    const recordAdvance = req.body.recordAdvancePayment === true || req.body.recordAdvancePayment === 'true';
    if (recordAdvance && createAdvance > 0) {
        const { default: Payment } = await import('../models/Payment.js');
        const qType = quotation.documentType === 'estimate' ? 'estimate' : 'quotation';
        const advPayment = new Payment({
            direction: 'received',
            customerId: quotation.customerId || undefined,
            bankAccountId: req.body.bankAccountId || undefined,
            amount: createAdvance,
            method: req.body.paymentMethod || 'cash',
            paymentDate: new Date(),
            partyName: quotation.vehicleOwner || quotation.customerName || 'Valued Customer',
            customerPhone: quotation.customerPhone || quotation.contactPerson?.mobile || quotation.contactPerson?.phone || '', // WhatsApp only as last fallback (in smsService)
            vehicleNo: quotation.vehicleNo || '',
            allocations: [{
                documentType: qType,
                documentId: quotation._id,
                documentNumber: quotation.quoteNumber,
                amount: createAdvance
            }],
            notes: `Advance payment for ${qType === 'estimate' ? 'Estimate' : 'Quotation'} ${quotation.quoteNumber}`,
            receivedBy: req.user._id,
            createdBy: req.user._id
        });
        await advPayment.save();
        advanceReceipt = { _id: advPayment._id, paymentNumber: advPayment.paymentNumber, publicToken: advPayment.publicToken, amount: advPayment.amount };

        if (req.body.bankAccountId && req.body.paymentMethod !== 'cash') {
            const { default: BankAccount } = await import('../models/BankAccount.js');
            const bankAccount = await BankAccount.findById(req.body.bankAccountId);
            if (bankAccount) {
                bankAccount.balance = +(bankAccount.balance + createAdvance).toFixed(2);
                await bankAccount.save();
            }
        }

        // Separate receipt SMS only when the form is not putting the receipt link in its own SMS
        const combineReceiptSms = req.body.combineReceiptSms === true || req.body.combineReceiptSms === 'true';
        if (!combineReceiptSms && req.body.sendSms !== false && req.body.sendSms !== 'false') {
            let hostOrigin = req.get('origin') || `${req.protocol}://${req.get('host')}`;
            if (!hostOrigin || hostOrigin.includes(':5000')) {
                hostOrigin = process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',')[0].trim() : 'https://manage.glxgroup.lk';
            }
            if (hostOrigin.includes(',')) hostOrigin = hostOrigin.split(',')[0].trim();
            import('../services/smsService.js').then(({ sendPaymentReceiptSms }) => {
                sendPaymentReceiptSms(advPayment, hostOrigin).catch(() => {});
            }).catch(() => {});
        }
    }

    // Send SMS with public document link only if explicitly requested/confirmed
    const targetPhone = req.body.recipientPhone || quotation.customerPhone || req.body.customerPhone;
    if (targetPhone && req.body.sendSms === true) {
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

        sendPublicDocumentSms(quotation, targetPhone, quotation.documentType || 'quotation', hostOrigin, req.body.customMessage)
            .then(() => console.log(`[Quotation Confirmed SMS] Dispatched successfully to ${targetPhone}`))
            .catch(err => console.error('[Quotation SMS Dispatch Error]:', err.message));
    }

    res.status(201).json({ success: true, data: quotation, advanceReceipt });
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
 * @desc    Get quotations
 * @route   GET /api/quotations
 * @access  Private
 */
export const getQuotations = asyncHandler(async (req, res) => {
    const { status, documentType, search, vehicleNo, startDate, endDate, page = 1, limit = 1000 } = req.query;
    const filter = { deletedAt: null };
    if (status) filter.status = status;
    if (documentType) filter.documentType = documentType;

    const andConditions = [];

    if (search) {
        const vehicleRegex = buildFlexibleVehicleRegex(search);
        andConditions.push({
            $or: [
                { quoteNumber: { $regex: search, $options: 'i' } },
                { quotationCode: { $regex: search, $options: 'i' } },
                { customerName: { $regex: search, $options: 'i' } },
                { vehicleOwner: { $regex: search, $options: 'i' } },
                { vehicleNo: vehicleRegex },
                { vehicleModel: { $regex: search, $options: 'i' } },
                { insuranceCompany: { $regex: search, $options: 'i' } },
            ]
        });
    }

    if (vehicleNo && String(vehicleNo).trim()) {
        andConditions.push({ vehicleNo: buildFlexibleVehicleRegex(vehicleNo) });
    }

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
                { date: dateFilter },
                { createdAt: dateFilter }
            ]
        });
    }

    if (andConditions.length > 0) {
        filter.$and = andConditions;
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [quotations, total] = await Promise.all([
        Quotation.find(filter)
            .populate('customerId', 'displayName companyName customerCode primaryContact billingAddress introducer introducerName')
            .populate('introducer', 'firstName lastName callingName employeeCode designation')
            .populate('biller', 'firstName lastName')
            .populate('items.product', 'name productCode uom basePrice sku')
            .populate('createdBy', 'firstName lastName signature jobTitle')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(Number(limit))
            .lean(),
        Quotation.countDocuments(filter)
    ]);

    // Live-sync advanceAmount and balanceAmount from converted/source invoices
    try {
        const quoteIds = quotations.map(q => q._id);
        const convertedInvIds = quotations.map(q => q.convertedInvoiceId).filter(Boolean);
        const Invoice = (await import('../models/Invoice.js')).default;
        const linkedInvoices = await Invoice.find({
            $or: [
                { sourceDocumentId: { $in: quoteIds } },
                { _id: { $in: convertedInvIds } }
            ]
        }).select('_id sourceDocumentId invoiceNumber amountPaid balanceDue grandTotal').lean();

        const invByQuoteId = {};
        const invById = {};
        linkedInvoices.forEach(inv => {
            if (inv.sourceDocumentId) invByQuoteId[inv.sourceDocumentId.toString()] = inv;
            invById[inv._id.toString()] = inv;
        });

        quotations.forEach(q => {
            const linkedInv = (q.convertedInvoiceId && invById[q.convertedInvoiceId.toString()]) || invByQuoteId[q._id.toString()];
            if (linkedInv && linkedInv.amountPaid !== undefined) {
                q.advanceAmount = Number(linkedInv.amountPaid || 0);
                q.balanceAmount = Number(linkedInv.balanceDue !== undefined ? linkedInv.balanceDue : Math.max(0, Number(q.grandTotal || 0) - q.advanceAmount));
            }
        });
    } catch (err) {
        console.error('[GetQuotations live-sync error]:', err.message);
    }

    res.json({
        success: true,
        data: quotations,
        total,
        page: Number(page),
        pages: Math.ceil(total / Number(limit))
    });
});

/**
 * @desc    Get quotation by ID
 * @route   GET /api/quotations/:id
 * @access  Private
 */
export const getQuotationById = asyncHandler(async (req, res) => {
    const quotation = await Quotation.findById(req.params.id)
        .populate('customerId', 'displayName companyName primaryContact billingAddress introducer introducerName')
        .populate('introducer', 'firstName lastName callingName employeeCode designation')
        .populate('biller', 'firstName lastName')
        .populate('items.product', 'name productCode uom basePrice sku')
        .populate('createdBy', 'firstName lastName signature jobTitle')
        .populate('updatedBy', 'firstName lastName username role email')
        .populate('editHistory.editedBy', 'firstName lastName username role email')
        .lean();

    if (!quotation) {
        res.status(404);
        throw new Error('Quotation not found');
    }

    // Live-sync advanceAmount and balanceAmount with linked invoice
    try {
        const Invoice = (await import('../models/Invoice.js')).default;
        let linkedInv = null;
        if (quotation.convertedInvoiceId) {
            linkedInv = await Invoice.findById(quotation.convertedInvoiceId).lean();
        }
        if (!linkedInv) {
            linkedInv = await Invoice.findOne({ sourceDocumentId: quotation._id }).lean();
        }
        if (!linkedInv && quotation.quoteNumber) {
            linkedInv = await Invoice.findOne({ sourceDocumentCode: quotation.quoteNumber }).lean();
        }
        if (linkedInv && linkedInv.amountPaid !== undefined) {
            quotation.advanceAmount = Number(linkedInv.amountPaid || 0);
            quotation.balanceAmount = Number(linkedInv.balanceDue !== undefined ? linkedInv.balanceDue : Math.max(0, Number(quotation.grandTotal || 0) - quotation.advanceAmount));
        }
    } catch (err) {
        console.error('[GetQuotationById live-sync error]:', err.message);
    }

    if (!quotation.publicToken) {
        const token = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
        await Quotation.updateOne({ _id: quotation._id }, { $set: { publicToken: token } });
        quotation.publicToken = token;
    }

    res.json({ success: true, data: quotation });
});

/**
 * @desc    Update a quotation
 * @route   PUT /api/crm/quotations/:id
 * @access  Private
 */
export const updateQuotation = asyncHandler(async (req, res) => {
    if (req.body.customerId === '') delete req.body.customerId;

    if (Array.isArray(req.body.items)) {
        req.body.items = req.body.items.map(item => {
            if (!item.product || item.product === '') {
                delete item.product;
            }
            return item;
        });
    }

    // Auto-register unregistered customer if customerName is provided but customerId is not
    if (!req.body.customerId && req.body.customerName) {
        const { default: Customer } = await import('../models/Customer.js');
        let customer = await Customer.findOne({
            displayName: { $regex: new RegExp('^' + req.body.customerName.trim() + '$', 'i') }
        });
        if (!customer) {
            customer = new Customer({
                displayName: req.body.customerName.trim(),
                companyName: req.body.customerName.trim(),
                primaryContact: {
                    email: req.body.customerEmail || undefined,
                    phone: req.body.customerPhone || undefined
                },
                billingAddress: req.body.customerAddress ? {
                    line1: req.body.customerAddress,
                    city: '',
                    country: 'Sri Lanka'
                } : undefined,
                status: 'active',
                createdBy: req.user._id
            });
            await customer.save();
        }
        req.body.customerId = customer._id;
    }

    const existing = await Quotation.findById(req.params.id);
    if (!existing) {
        res.status(404);
        throw new Error('Quotation not found');
    }

    if (existing.status === 'converted' || existing.convertedInvoiceId) {
        res.status(400);
        throw new Error('Converted quotations/estimates are locked and cannot be edited. Please revert the conversion first.');
    }

    Object.assign(existing, req.body);
    const newEditCount = (existing.editCount || 0) + 1;
    existing.editCount = newEditCount;
    existing.version = (existing.version || 1) + 1;
    existing.updatedBy = req.user._id;

    if (!Array.isArray(existing.editHistory)) {
        existing.editHistory = [];
    }
    existing.editHistory.push({
        editNumber: newEditCount,
        editedAt: new Date(),
        editedBy: req.user._id,
        editedByName: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || req.user.username || 'User',
        userRole: req.user.role || 'user',
        notes: req.body.editReason || req.body.notes || '',
    });

    await existing.save();
    const quotation = existing;

    // Warranty typed on this quotation/estimate goes into the suggestion list (only when ticked)
    if (req.body.warrantyCondition !== undefined || req.body.showWarranty !== undefined) {
        await rememberDocumentWarranty(quotation, req.user?._id);
    }

    // If quotation is linked to a project, sync project financials
    if (quotation.convertedProjectId) {
        const { default: Project } = await import('../models/Project.js');
        await Project.findByIdAndUpdate(quotation.convertedProjectId, {
            quotedPrice: quotation.grandTotal
        });
    }

    createAuditLog({
        action: 'update',
        module: 'crm',
        documentId: quotation._id,
        description: `Updated quotation ${quotation.quoteNumber}`,
        req
    });

    // Send SMS to customer with public view link upon update only if explicitly approved
    if (req.body.sendSms === true && (req.body.recipientPhone || quotation.customerPhone)) {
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

        const targetPhone = req.body.recipientPhone || quotation.customerPhone;
        sendPublicDocumentSms(quotation, targetPhone, quotation.documentType || 'quotation', hostOrigin, req.body.customMessage)
            .then(() => console.log(`[Quotation/Estimate Confirmed Update SMS] Dispatched to ${targetPhone}`))
            .catch(err => console.error('[Quotation/Estimate Update SMS Error]:', err.message));
    }

    const populated = await Quotation.findById(quotation._id)
        .populate('customerId', 'displayName companyName primaryContact billingAddress introducer introducerName')
        .populate('introducer', 'firstName lastName callingName employeeCode designation')
        .populate('biller', 'firstName lastName')
        .populate('items.product', 'name productCode uom basePrice sku')
        .populate('createdBy', 'firstName lastName signature jobTitle')
        .populate('updatedBy', 'firstName lastName username role email')
        .populate('editHistory.editedBy', 'firstName lastName username role email')
        .lean();

    res.json({ success: true, data: populated || quotation });
});

/**
 * @desc    Delete a quotation (soft)
 * @route   DELETE /api/crm/quotations/:id
 * @access  Private
 */
export const deleteQuotation = asyncHandler(async (req, res) => {
    const quotation = await Quotation.findById(req.params.id);
    if (!quotation) {
        res.status(404);
        throw new Error('Quotation not found');
    }

    if (quotation.status === 'converted' || quotation.convertedInvoiceId) {
        res.status(400);
        throw new Error('Converted quotations/estimates are locked and cannot be deleted. Please revert the conversion first.');
    }
    quotation.deletedAt = new Date();
    await quotation.save();

    createAuditLog({
        action: 'delete',
        module: 'crm',
        documentId: quotation._id,
        description: `Deleted quotation ${quotation.quoteNumber}`,
        req
    });

    res.json({ success: true, message: 'Quotation deleted' });
});

/**
 * @desc    Convert quotation or estimate to invoice
 * @route   POST /api/crm/quotations/:id/convert-to-invoice
 * @access  Private
 */
export const convertQuotationToInvoice = asyncHandler(async (req, res) => {
    const quotation = await Quotation.findById(req.params.id);
    if (!quotation) {
        res.status(404);
        throw new Error('Document not found');
    }

    const requestedType = req.body.invoiceType || 'commercial';
    const isRequestingProforma = requestedType === 'proforma';

    if (quotation.status === 'converted' && quotation.convertedInvoiceId) {
        // Return existing invoice only if it matches requested document type
        const { default: Invoice } = await import('../models/Invoice.js');
        const existingInvoice = await Invoice.findById(quotation.convertedInvoiceId);
        if (existingInvoice) {
            const isExistingProforma = existingInvoice.invoiceType === 'proforma' || existingInvoice.invoiceNumber?.startsWith('PI') || existingInvoice.invoiceNumber?.includes('/PI/');
            if (isExistingProforma === isRequestingProforma) {
                return res.json({ success: true, message: 'Already converted', data: existingInvoice });
            }
        }
    }

    const { default: Invoice } = await import('../models/Invoice.js');

    const invoiceItems = (quotation.items || []).map((item, index) => {
        const qty = Number(item.quantity || 1);
        const unitPrice = Number(item.unitPrice || 0);
        const isTradeIn = unitPrice < 0;
        const discRate = isTradeIn ? 0 : Math.max(0, Number(item.discount || 0));
        const discAmount = isTradeIn ? 0 : +(discRate * qty).toFixed(2);
        const subtotal = +(qty * unitPrice).toFixed(2);
        const total = isTradeIn ? subtotal : +(subtotal - discAmount).toFixed(2);

        return {
            lineNumber: index + 1,
            productId: item.product || undefined,
            productName: item.productName || 'Custom Line Item',
            productTranslation: item.productTranslation || '',
            description: item.description || '',
            quantity: qty,
            unitOfMeasure: 'pcs',
            unitPrice: unitPrice,
            discount: discRate,
            discountPercent: 0,
            discountAmount: discAmount,
            taxRate: 0,
            taxAmount: 0,
            taxable: false,
            lineSubtotal: subtotal,
            lineDiscount: discAmount,
            lineTotal: total
        };
    });

    if (quotation.laborCost && Number(quotation.laborCost) > 0) {
        invoiceItems.push({
            lineNumber: invoiceItems.length + 1,
            productName: 'Labor Charge / Workmanship',
            description: 'Engineering Labor Cost',
            quantity: 1,
            unitOfMeasure: 'job',
            unitPrice: Number(quotation.laborCost),
            discountPercent: 0,
            discountAmount: 0,
            taxRate: 0,
            taxAmount: 0,
            taxable: false,
            lineSubtotal: Number(quotation.laborCost),
            lineTotal: Number(quotation.laborCost)
        });
    }

    const { default: Payment } = await import('../models/Payment.js');
    const existingPayments = await Payment.find({
        'allocations.documentId': quotation._id,
        deletedAt: null
    }).sort({ paymentDate: 1 });

    const totalPaymentsOnQuote = existingPayments.reduce((sum, p) => {
        const alloc = p.allocations.find(a => String(a.documentId) === String(quotation._id));
        return sum + Number(alloc?.amount || p.amount || 0);
    }, 0);

    const advancePaid = Math.max(totalPaymentsOnQuote, Number(req.body.advanceAmount !== undefined ? req.body.advanceAmount : quotation.advanceAmount || 0));
    const grandTotal = Number(quotation.grandTotal || 0);
    const balanceDue = Math.max(0, +(grandTotal - advancePaid).toFixed(2));
    let initialPaymentStatus = 'unpaid';
    if (advancePaid >= grandTotal && grandTotal > 0) {
        initialPaymentStatus = 'paid';
    } else if (advancePaid > 0) {
        initialPaymentStatus = 'partially_paid';
    }

    const invoice = new Invoice({
        invoiceType: isRequestingProforma ? 'proforma' : 'standard',
        sourceDocumentType: quotation.documentType || 'quotation',
        sourceDocumentId: quotation._id,
        sourceDocumentCode: quotation.quoteNumber || quotation.quotationCode,

        insuranceCompany: quotation.insuranceCompany || '',
        vehicleOwner: quotation.vehicleOwner || quotation.customerName || '',
        vehicleNo: quotation.vehicleNo || '',
        vehicleModel: quotation.vehicleModel || '',
        jobCaption: quotation.jobCaption || '',
        salesRep: quotation.salesRep || '',
        vatNumber: quotation.vatNumber || quotation.customerVatNumber || '',
        brNumber: quotation.brNumber || quotation.customerBrNumber || '',
        idNumber: quotation.idNumber || quotation.customerIdNumber || '',
        whatsappNum: quotation.whatsappNum || '',
        customerPhone: quotation.customerPhone || '',
        customerEmail: quotation.customerEmail || '',
        customerAddress: quotation.customerAddress || '',
        introducer: quotation.introducer || undefined,
        introducerName: quotation.introducerName || '',
        biller: quotation.biller || undefined,
        billerName: quotation.billerName || '',
        branch: quotation.branch || 'JA-ELA',

        numberPlateImage: quotation.numberPlateImage || '',
        lorryBodyImage: quotation.lorryBodyImage || '',
        photos: Array.isArray(quotation.photos) ? quotation.photos : [],

        bodyDimensions: quotation.bodyDimensions || { length: '', width: '', height: '' },
        specifications: quotation.specifications || [],
        warrantyInfo: quotation.warrantyInfo || quotation.warrantyCondition || '',
        paymentConditions: quotation.paymentConditions || [],

        conditionOfPayments: quotation.conditionOfPayments || '',
        completionOfWork: quotation.completionOfWork || '',
        validityQuotation: quotation.validityQuotation || '',
        warrantyCondition: quotation.warrantyCondition || quotation.warrantyInfo || '',
        showWarranty: quotation.showWarranty,
        remarks: quotation.remarks || quotation.notes || '',

        customerId: quotation.customerId || undefined,
        customerSnapshot: {
            name: quotation.customerName || 'Walk-in Customer',
            code: quotation.customerEmail || '',
            contactName: quotation.customerPhone || '',
            vatNumber: quotation.vatNumber || quotation.customerVatNumber || '',
            brNumber: quotation.brNumber || quotation.customerBrNumber || '',
            idNumber: quotation.idNumber || quotation.customerIdNumber || '',
            whatsappNum: quotation.whatsappNum || '',
            salesRep: quotation.salesRep || '',
        },
        billingAddress: {
            line1: quotation.customerAddress || ''
        },

        invoiceDate: new Date(),
        dueDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), // 14 days default
        items: invoiceItems,
        subtotal: quotation.totalAmount || quotation.grandTotal || 0,
        otherCharges: 0, // Labor cost is already included in invoiceItems
        totalDiscount: quotation.discount || 0,
        totalTax: quotation.tax || 0,
        grandTotal: grandTotal,
        amountPaid: advancePaid,
        advancePercentage: 0,
        advanceAmount: advancePaid,
        balanceDue: balanceDue,
        showAdvanceOnInvoice: advancePaid > 0,
        paymentStatus: initialPaymentStatus,
        lastPaymentDate: existingPayments.length > 0 ? existingPayments[existingPayments.length - 1].paymentDate : (advancePaid > 0 ? new Date() : undefined),
        notes: quotation.notes || `Converted from ${quotation.documentType || 'quotation'} ${quotation.quoteNumber}`,

        status: 'approved',
        createdBy: req.user._id
    });

    await invoice.save();

    // Transfer existing quotation advance payments to this newly converted invoice
    for (const p of existingPayments) {
        let updated = false;
        p.allocations.forEach(a => {
            if (String(a.documentId) === String(quotation._id)) {
                a.documentType = 'invoice';
                a.documentId = invoice._id;
                a.documentNumber = invoice.invoiceNumber;
                updated = true;
            }
        });
        if (updated) {
            p.notes = (p.notes ? p.notes + ' | ' : '') + `Transferred from ${quotation.documentType || 'quotation'} ${quotation.quoteNumber} to Invoice ${invoice.invoiceNumber}`;
            await p.save();
        }
    }

    // If additional advance was paid during conversion
    const additionalAdvance = +(advancePaid - totalPaymentsOnQuote).toFixed(2);
    if (additionalAdvance > 0) {
        const { default: BankAccount } = await import('../models/BankAccount.js');
        const payment = new Payment({
            direction: 'received',
            customerId: quotation.customerId || undefined,
            bankAccountId: req.body.bankAccountId || undefined,
            amount: additionalAdvance,
            method: req.body.paymentMethod || 'cash',
            paymentDate: new Date(),
            partyName: quotation.vehicleOwner || quotation.customerName || 'Valued Customer',
            customerPhone: quotation.customerPhone || quotation.contactPerson?.mobile || quotation.contactPerson?.phone || '', // WhatsApp only as last fallback (in smsService)
            vehicleNo: quotation.vehicleNo || '',
            allocations: [{
                documentType: 'invoice',
                documentId: invoice._id,
                documentNumber: invoice.invoiceNumber,
                amount: additionalAdvance
            }],
            transactionReference: req.body.paymentReference || undefined,
            receivedBy: req.user._id,
            createdBy: req.user._id,
            notes: `Advance payment during conversion from ${quotation.quoteNumber} to Invoice ${invoice.invoiceNumber}`
        });
        await payment.save();

        if (req.body.bankAccountId) {
            const bankAccount = await BankAccount.findById(req.body.bankAccountId);
            if (bankAccount) {
                bankAccount.balance = +(bankAccount.balance + additionalAdvance).toFixed(2);
                await bankAccount.save();
            }
        }

        // Dispatch Advance Payment Receipt SMS
        let hostOrigin = req.get('origin') || `${req.protocol}://${req.get('host')}`;
        if (!hostOrigin || hostOrigin.includes('localhost:5000') || hostOrigin.includes(':5000')) {
            hostOrigin = process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',')[0].trim() : 'https://manage.glxgroup.lk';
        }
        if (hostOrigin.includes(',')) hostOrigin = hostOrigin.split(',')[0].trim();
        import('../services/smsService.js').then(({ sendPaymentReceiptSms }) => {
            sendPaymentReceiptSms(payment, hostOrigin).catch(() => {});
        }).catch(() => {});
    }

    if (invoice.invoiceType !== 'proforma') {
        const { deductStockForInvoice } = await import('./invoiceController.js');
        await deductStockForInvoice(invoice, req.user._id);
    }

    await Quotation.updateOne(
        { _id: quotation._id },
        { $set: { status: 'converted', convertedInvoiceId: invoice._id, advanceAmount: advancePaid, balanceAmount: balanceDue } }
    );

    createAuditLog({
        action: 'create',
        module: 'invoices',
        documentId: invoice._id,
        documentCode: invoice.invoiceNumber,
        description: `Converted ${quotation.documentType || 'quotation'} ${quotation.quoteNumber} to Invoice ${invoice.invoiceNumber}`,
        req
    });

    res.status(201).json({ success: true, message: 'Converted to Invoice successfully', data: invoice });
});

/**
 * @desc    Convert quotation or estimate to project
 * @route   POST /api/crm/quotations/:id/convert-to-project
 * @access  Private
 */
export const convertQuotationToProject = asyncHandler(async (req, res) => {
    const quotation = await Quotation.findById(req.params.id);
    if (!quotation) {
        res.status(404);
        throw new Error('Document not found');
    }

    if (quotation.status === 'converted' && quotation.convertedProjectId) {
        const Project = mongoose.model('Project');
        const existingProject = await Project.findById(quotation.convertedProjectId);
        if (existingProject) {
            return res.json({ success: true, message: 'Already converted', data: existingProject });
        }
    }

    const { yard, assignedEmployees, details } = req.body;
    const Project = mongoose.model('Project');

    const project = new Project({
        name: `${quotation.customerName || 'Walk-in Customer'} - ${quotation.vehicleNo || quotation.quoteNumber || 'Project'}`,
        customer: quotation.customerId || undefined,
        quotation: quotation._id,
        yard: yard || '',
        details: details || quotation.jobCaption || '',
        assignedEmployees: assignedEmployees || [],
        quotedPrice: quotation.grandTotal || 0,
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
        const Invoice = mongoose.model('Invoice');
        const Payment = mongoose.model('Payment');
        const BankAccount = mongoose.model('BankAccount');

        // 1. Create a Commercial Invoice for the advance payment
        const invoice = new Invoice({
            invoiceType: 'commercial',
            sourceDocumentType: 'quotation',
            sourceDocumentId: quotation._id,
            sourceDocumentCode: quotation.quoteNumber,
            projectId: project._id,
            customerId: project.customer,
            invoiceDate: new Date(),
            dueDate: new Date(),
            items: [{
                productName: `Advance Payment for Project ${project.projectNumber}`,
                quantity: 1,
                unitPrice: advanceAmount,
                lineSubtotal: advanceAmount,
                lineTotal: advanceAmount,
                taxable: false,
                taxRate: 0,
                taxAmount: 0
            }],
            subtotal: advanceAmount,
            grandTotal: advanceAmount,
            amountPaid: advanceAmount,
            balanceDue: 0,
            paymentStatus: 'paid',
            status: 'approved',
            createdBy: req.user._id
        });
        await invoice.save();

        // 2. Register a Payment entry
        const payment = new Payment({
            direction: 'received',
            customerId: project.customer,
            bankAccountId: req.body.bankAccountId || undefined,
            amount: advanceAmount,
            method: req.body.paymentMethod || 'cash',
            paymentDate: new Date(),
            partyName: quotation.customerName || 'Walk-in Customer',
            customerPhone: quotation.customerPhone || quotation.contactPerson?.mobile || quotation.contactPerson?.phone || '', // WhatsApp only as last fallback (in smsService)
            allocations: [{
                documentType: 'invoice',
                documentId: invoice._id,
                documentNumber: invoice.invoiceNumber,
                amount: advanceAmount
            }],
            receivedBy: req.user._id,
            createdBy: req.user._id,
            notes: `Advance payment for Project ${project.projectNumber}`
        });
        await payment.save();

        // 3. Update Bank/Cash Account balance if provided
        if (req.body.bankAccountId) {
            const bankAccount = await BankAccount.findById(req.body.bankAccountId);
            if (bankAccount) {
                bankAccount.balance = +(bankAccount.balance + advanceAmount).toFixed(2);
                await bankAccount.save();
            }
        }

        // Dispatch Advance Payment Receipt SMS
        let hostOrigin = req.get('origin') || `${req.protocol}://${req.get('host')}`;
        if (!hostOrigin || hostOrigin.includes('localhost:5000') || hostOrigin.includes(':5000')) {
            hostOrigin = process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',')[0].trim() : 'https://manage.glxgroup.lk';
        }
        if (hostOrigin.includes(',')) hostOrigin = hostOrigin.split(',')[0].trim();
        import('../services/smsService.js').then(({ sendPaymentReceiptSms }) => {
            sendPaymentReceiptSms(payment, hostOrigin).catch(() => {});
        }).catch(() => {});
    }

    await Quotation.updateOne(
        { _id: quotation._id },
        { $set: { status: 'converted', convertedProjectId: project._id } }
    );

    createAuditLog({
        action: 'create',
        module: 'projects',
        documentId: project._id,
        documentCode: project.projectNumber,
        description: `Converted ${quotation.documentType || 'quotation'} ${quotation.quoteNumber} to Project ${project.projectNumber}`,
        req
    });

    res.status(201).json({ success: true, message: 'Converted to Project successfully', data: project });
});

/**
 * @desc    Revert converted quotation/estimate back to draft status with Admin password
 * @route   POST /api/crm/quotations/:id/revert-conversion
 * @access  Private (Requires Admin Password)
 */
export const revertQuotationConversion = asyncHandler(async (req, res) => {
    const { adminPassword } = req.body;
    if (!adminPassword) {
        res.status(400);
        throw new Error('Admin password is required to revert conversion');
    }

    const { default: User } = await import('../models/User.js');
    let authorized = false;

    // First check if current user is admin and password matches
    if (req.user) {
        const currentUser = await User.findById(req.user._id).select('+password');
        if (currentUser && currentUser.password) {
            const isMatch = await currentUser.matchPassword(adminPassword);
            if (isMatch && ['admin', 'superadmin', 'manager'].includes(currentUser.role)) {
                authorized = true;
            }
        }
    }

    // If current user is not admin or password didn't match, check if password matches ANY active admin user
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

    const quotation = await Quotation.findById(req.params.id);
    if (!quotation) {
        res.status(404);
        throw new Error('Quotation not found');
    }

    if (quotation.status !== 'converted') {
        res.status(400);
        throw new Error('Document is not in converted status');
    }

    // Soft delete or cancel converted invoice if exists
    if (quotation.convertedInvoiceId) {
        const { default: Invoice } = await import('../models/Invoice.js');
        const invoice = await Invoice.findById(quotation.convertedInvoiceId);
        if (invoice) {
            invoice.deletedAt = new Date();
            invoice.status = 'cancelled';
            invoice.cancellationReason = `Reverted conversion by Admin (${req.user?.firstName || 'Admin'})`;
            await invoice.save();
        }
    }

    // Soft delete or cancel converted project if exists
    if (quotation.convertedProjectId) {
        const Project = mongoose.model('Project');
        const project = await Project.findById(quotation.convertedProjectId);
        if (project) {
            project.deletedAt = new Date();
            project.status = 'cancelled';
            await project.save();
        }
    }

    quotation.status = 'draft';
    quotation.convertedInvoiceId = undefined;
    quotation.convertedProjectId = undefined;
    await quotation.save();

    createAuditLog({
        action: 'update',
        module: 'crm',
        documentId: quotation._id,
        documentCode: quotation.quoteNumber,
        description: `Reverted conversion of quotation ${quotation.quoteNumber} back to draft with Admin Password`,
        req
    });

    res.json({ success: true, message: 'Quotation conversion reverted back to Draft successfully', data: quotation });
});

/**
 * @desc    Cancel a quotation
 * @route   PATCH /api/crm/quotations/:id/cancel
 * @access  Private (sales.edit)
 */
export const cancelQuotation = asyncHandler(async (req, res) => {
    const { reason, cancelLinkedProject } = req.body;
    const quotation = await Quotation.findById(req.params.id);
    if (!quotation) {
        res.status(404);
        throw new Error('Quotation not found');
    }

    if (quotation.status === 'converted' || quotation.convertedInvoiceId) {
        res.status(400);
        throw new Error('Converted quotations/estimates are locked and cannot be cancelled directly. Please revert the conversion first.');
    }

    quotation.status = 'cancelled';
    quotation.cancellationReason = reason || 'Quotation cancelled by user';
    quotation.cancelledBy = req.user._id;
    quotation.cancelledAt = new Date();

    if (cancelLinkedProject && quotation.convertedProjectId) {
        const Project = mongoose.model('Project');
        const project = await Project.findById(quotation.convertedProjectId);
        if (project) {
            project.status = 'cancelled';
            project.cancellationReason = reason || `Project cancelled alongside Quotation ${quotation.quoteNumber}`;
            project.updatedBy = req.user._id;
            await project.save();
        }
    }

    await quotation.save();

    createAuditLog({
        action: 'update',
        module: 'crm',
        documentId: quotation._id,
        documentCode: quotation.quoteNumber,
        description: `Cancelled quotation ${quotation.quoteNumber}: ${quotation.cancellationReason}`,
        req
    });

    res.json({ success: true, message: 'Quotation cancelled successfully', data: quotation });
});

/**
 * @desc    Cancel only the converted Project linked to a quotation and revert quotation to Draft
 * @route   PATCH /api/crm/quotations/:id/cancel-project
 * @access  Private (sales.edit)
 */
export const cancelConvertedProject = asyncHandler(async (req, res) => {
    const { reason } = req.body;
    const quotation = await Quotation.findById(req.params.id);
    if (!quotation) {
        res.status(404);
        throw new Error('Quotation not found');
    }

    let projectNumber = '';
    if (quotation.convertedProjectId) {
        const Project = mongoose.model('Project');
        const project = await Project.findById(quotation.convertedProjectId);
        if (project) {
            projectNumber = project.projectNumber || '';
            project.status = 'cancelled';
            project.cancellationReason = reason || `Project cancelled from Quotation ${quotation.quoteNumber}`;
            project.updatedBy = req.user._id;
            await project.save();
        }
    }

    quotation.status = 'draft';
    quotation.convertedProjectId = undefined;
    await quotation.save();

    createAuditLog({
        action: 'update',
        module: 'crm',
        documentId: quotation._id,
        documentCode: quotation.quoteNumber,
        description: `Cancelled Project ${projectNumber} linked to Quotation ${quotation.quoteNumber}. Quotation reverted to Draft.`,
        req
    });

    res.json({ 
        success: true, 
        message: `Project ${projectNumber ? `(${projectNumber}) ` : ''}cancelled successfully. Quotation has been returned to Draft.`, 
        data: quotation 
    });
});

