import mongoose from 'mongoose';
import Invoice from '../models/Invoice.js';
import Quotation from '../models/Quotation.js';
import Payment from '../models/Payment.js';

const round2 = (n) => +Number(n || 0).toFixed(2);

/**
 * Payment ledger for one quotation / estimate / invoice.
 *
 * A quotation and the invoice made from it share their payments (paymentController keeps
 * quote.advanceAmount and inv.amountPaid in sync), so payments recorded on either one are
 * listed. Cancelled payments are left out. Customer advance refunds add back to the balance.
 *
 * Returns null when no invoice or quotation has that id.
 */
export async function buildDocumentLedger(documentId) {
    if (!documentId || !mongoose.Types.ObjectId.isValid(documentId)) return null;

    let docType = null;
    let doc = await Invoice.findById(documentId)
        .populate('customerId', 'displayName companyName primaryContact')
        .lean();
    if (doc) {
        docType = doc.invoiceType === 'proforma' ? 'proforma_invoice' : 'invoice';
    } else {
        doc = await Quotation.findById(documentId)
            .populate('customerId', 'displayName companyName primaryContact')
            .lean();
        if (!doc) return null;
        docType = doc.documentType === 'estimate' ? 'estimate' : 'quotation';
    }

    // Collect the linked documents whose payments count for this one
    const linkedIds = new Set([String(doc._id)]);
    const linkedDocs = [];
    if (docType === 'quotation' || docType === 'estimate') {
        const invoices = await Invoice.find({
            $or: [
                ...(doc.convertedInvoiceId ? [{ _id: doc.convertedInvoiceId }] : []),
                { sourceDocumentId: doc._id },
            ],
        }).select('_id invoiceNumber').lean();
        invoices.forEach((i) => { linkedIds.add(String(i._id)); linkedDocs.push(i.invoiceNumber); });
    } else {
        const or = [{ convertedInvoiceId: doc._id }];
        if (doc.sourceDocumentId && ['quotation', 'estimate'].includes(doc.sourceDocumentType)) {
            or.push({ _id: doc.sourceDocumentId });
        }
        const quotes = await Quotation.find({ $or: or }).select('_id quoteNumber quotationCode').lean();
        quotes.forEach((q) => { linkedIds.add(String(q._id)); linkedDocs.push(q.quoteNumber || q.quotationCode); });
    }

    const idList = [...linkedIds].map((id) => new mongoose.Types.ObjectId(id));
    const payments = await Payment.find({
        'allocations.documentId': { $in: idList },
        status: { $ne: 'cancelled' },
    })
        .populate('receivedBy', 'firstName lastName')
        .populate('createdBy', 'firstName lastName')
        .sort({ paymentDate: 1, createdAt: 1 })
        .lean();

    const docTotal = round2(doc.grandTotal !== undefined ? doc.grandTotal : doc.totalAmount);
    const docNumber = doc.invoiceNumber || doc.quoteNumber || doc.quotationCode || '';
    const docDate = doc.invoiceDate || doc.createdAt;

    const entries = [];
    let balance = docTotal;
    let totalPaid = 0;
    let totalRefunded = 0;

    for (const p of payments) {
        const amount = round2((p.allocations || [])
            .filter((a) => a?.documentId && linkedIds.has(String(a.documentId)))
            .reduce((s, a) => s + Number(a.amount || 0), 0));
        if (amount <= 0) continue;

        const isRefund = p.direction === 'paid' || p.voucherType === 'customer_advance_refund';
        if (isRefund) {
            balance = round2(balance + amount);
            totalRefunded = round2(totalRefunded + amount);
        } else {
            balance = round2(balance - amount);
            totalPaid = round2(totalPaid + amount);
        }

        const by = p.receivedBy || p.createdBy;
        let reference = '';
        if (p.method === 'cheque') reference = `Chq ${p.chequeNumber || ''}${p.bankName ? ` - ${p.bankName}` : ''}`.trim();
        else if (p.transactionReference) reference = p.transactionReference;
        else if (p.bankName) reference = p.bankName;

        entries.push({
            paymentId: p._id,
            paymentNumber: p.paymentNumber,
            date: p.paymentDate || p.createdAt,
            description: isRefund ? 'Refund to customer' : 'Payment received',
            method: p.method || 'cash',
            reference,
            debit: isRefund ? amount : 0,
            credit: isRefund ? 0 : amount,
            balance,
            handledBy: by ? `${by.firstName || ''} ${by.lastName || ''}`.trim() : '',
            notes: p.notes || '',
        });
    }

    // Older invoices can show an amount paid with no receipt record behind it
    const netFromReceipts = round2(totalPaid - totalRefunded);
    if (docType === 'invoice' || docType === 'proforma_invoice') {
        const recordedPaid = round2(doc.amountPaid);
        const gap = round2(recordedPaid - netFromReceipts);
        if (gap > 0.01) {
            entries.unshift({
                paymentId: null,
                paymentNumber: '—',
                date: docDate,
                description: 'Paid earlier (no receipt on record)',
                method: '',
                reference: '',
                debit: 0,
                credit: gap,
                balance: 0,
                handledBy: '',
                notes: '',
            });
            totalPaid = round2(totalPaid + gap);
            // recompute running balances in order
            let b = docTotal;
            for (const e of entries) {
                b = round2(b + e.debit - e.credit);
                e.balance = b;
            }
            balance = b;
        }
    }

    const customerName = doc.customerSnapshot?.name || doc.vehicleOwner || doc.customerName
        || doc.customerId?.displayName || doc.customerId?.companyName || '';
    const customerPhone = doc.customerPhone || doc.customerId?.primaryContact?.mobile
        || doc.customerId?.primaryContact?.phone || doc.customerSnapshot?.whatsappNum || '';

    return {
        document: {
            _id: doc._id,
            type: docType,
            number: docNumber,
            date: docDate,
            customerName,
            customerPhone,
            vehicleNo: doc.vehicleNo || '',
            grandTotal: docTotal,
            linkedDocuments: linkedDocs.filter(Boolean),
        },
        entries,
        totals: {
            documentTotal: docTotal,
            totalPaid,
            totalRefunded,
            netPaid: round2(totalPaid - totalRefunded),
            balanceDue: round2(balance),
        },
    };
}

export default buildDocumentLedger;
