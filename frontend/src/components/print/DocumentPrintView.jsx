import React, { forwardRef, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { getDocTranslation, translateCondition, defaultConditions } from '../../utils/documentTranslations';
import { useAuthStore } from '../../store/authStore';
import { getDocumentEditHistory, formatEditItem } from '../../utils/editHistoryUtils';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { useQueryClient } from '@tanstack/react-query';
import ConfirmDialog from '../ui/ConfirmDialog';
import DocumentEditLogModal from '../common/DocumentEditLogModal';

/* ─── format helpers ─────────────────────────────────────────────────── */
const fmt = (num, min = 2, max = 2) => {
    if (num === null || num === undefined || isNaN(num)) return '0.00';
    return Number(num).toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
};

const fmtDate = (dateStr) => {
    if (!dateStr) return '—';
    try {
        const d = new Date(dateStr);
        const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        return `${String(d.getDate()).padStart(2,'0')}/${months[d.getMonth()]}/${d.getFullYear()}`;
    } catch { return String(dateStr); }
};

const fmtTime = (dateStr) => {
    if (!dateStr) return '';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        // If date was saved as UTC midnight (00:00:00), it's a date-only field with no time
        if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) {
            return '';
        }
        return d.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
            timeZone: 'Asia/Colombo'
        });
    } catch { return ''; }
};

const fmtPrintTs = (d = new Date()) => {
    try {
        const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const day   = String(d.getDate()).padStart(2,'0');
        const mon   = months[d.getMonth()];
        const yr    = d.getFullYear();
        let h       = d.getHours();
        const mi    = String(d.getMinutes()).padStart(2,'0');
        const se    = String(d.getSeconds()).padStart(2,'0');
        const ampm  = h >= 12 ? 'PM' : 'AM';
        h = h % 12 || 12;
        return `${day}/${mon}/${yr}    ${h}:${mi}:${se}${ampm}`;
    } catch { return new Date().toLocaleString(); }
};

export const DOCUMENT_FONT_FAMILY = "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', Arial, sans-serif";

/* Line amounts for one item row (shared by the row renderer and the page splitter) */
const getLineAmounts = (item) => {
    const qty        = Number(item.quantity) || 1;
    const rate       = Number(item.unitPrice || item.rate || 0);
    const grossAmt   = qty * rate;
    const isTradeIn  = rate < 0 || grossAmt < 0;
    const discRate   = isTradeIn ? 0 : Number(item.discount  || 0);
    const discAmt    = isTradeIn ? 0 : (discRate > 0
        ? discRate * qty
        : Number(item.discountAmount || item.lineDiscount ||
            (item.discountPercent ? (grossAmt * item.discountPercent / 100) : 0)));
    const effDiscRate = discRate > 0 ? discRate : (qty > 0 ? +(discAmt / qty).toFixed(2) : 0);
    return { qty, rate, grossAmt, isTradeIn, discAmt, effDiscRate, hasDiscount: discAmt > 0 || effDiscRate > 0 };
};

/* Extra description text of an item, split into its lines (so long descriptions can continue on the next page) */
const getDescLines = (item) => {
    const mainName = item.productName || item.description || 'Line Item';
    const sinhalaName = item.productTranslation || item.sinhalaName || '';
    const descExtra = item.description && item.description !== mainName && item.description !== sinhalaName ? item.description : '';
    if (!descExtra) return [];
    const out = [];
    String(descExtra).replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').forEach((line) => out.push(...chunkLongLine(line)));
    return out;
};

/* Cut a very long line (no line breaks) into pieces of about 3 printed lines, at spaces where possible,
   so even a huge paragraph or a word with no spaces can continue on the next page. */
const MAX_LINE_CHARS = 200;
const chunkLongLine = (line) => {
    const chunks = [];
    let rest = line;
    while (rest.length > MAX_LINE_CHARS) {
        let cut = rest.lastIndexOf(' ', MAX_LINE_CHARS);
        if (cut < MAX_LINE_CHARS * 0.5) cut = MAX_LINE_CHARS; // no good space: cut inside the word
        chunks.push(rest.slice(0, cut));
        rest = rest.slice(cut).replace(/^ /, '');
    }
    chunks.push(rest);
    return chunks;
};

/* A4 page box used by every .print-page: min-height calc(297mm - 0.5in) */
const PX_PER_MM = 96 / 25.4;
const PAGE_BOX_PX = 297 * PX_PER_MM - 48;

/* ─── component ───────────────────────────────────────────────────── */
const DocumentPrintView = forwardRef(({ document: doc, companyInfo, useSinhalaLanguage = false, hideToolbar = false, hideLetterheadHeader = false }, ref) => {
    if (!doc) return null;

    const { user: currentUser } = useAuthStore();
    const [signatureScale, setSignatureScale] = useState('standard'); // 'standard' (72px) or 'large' (88px)
    const [signerChoice, setSignerChoice] = useState('auto'); // 'auto', 'my', 'company'

    const [lang, setLang]                   = useState(useSinhalaLanguage ? 'si' : 'en');
    const [showLetterheadHeader, setShowLH] = useState(!hideLetterheadHeader);
    const [showPhotosInPrint, setShowPhotos] = useState(true);
    const [isQuickEdit, setIsQuickEdit]     = useState(false);
    const [editedValues, setEditedValues]   = useState({});
    const [isEditLogOpen, setIsEditLogOpen] = useState(false);
    const qc = useQueryClient();
    const [isSaveConfirmOpen, setIsSaveConfirmOpen] = useState(false);
    const [isSavingTerms, setIsSavingTerms] = useState(false);

    // Real row/section heights measured from a hidden copy of the document (used to split pages exactly)
    const measureRef = useRef(null);
    const measureKeyRef = useRef('');
    const pageEls = useRef([]);
    const [measured, setMeasured] = useState(null);
    // Extra safety space added only if a rendered page still overflows A4 (self-correcting)
    const [pageSlack, setPageSlack] = useState(0);

    useEffect(() => {
        setShowLH(!hideLetterheadHeader);
    }, [hideLetterheadHeader]);

    useEffect(() => {
        if (useSinhalaLanguage) {
            setLang('si');
        }
    }, [useSinhalaLanguage]);

    const t = getDocTranslation(lang);

    /* ── active signature & signer resolution ── */
    let activeSignature = null;
    let signerName = '';
    let signerTitle = '';

    if (signerChoice === 'company') {
        activeSignature = companyInfo?.bossSignature || '';
        signerName = '';
        signerTitle = companyInfo?.bossTitle || 'Authorized Person';
    } else if (signerChoice === 'my' && currentUser?.signature) {
        activeSignature = currentUser.signature;
        signerName = currentUser.fullName || `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim();
        signerTitle = currentUser.jobTitle || (currentUser.role === 'admin' ? 'Managing Director' : 'Manager');
    } else {
        // Auto: prioritize logged in manager's signature, then creator's signature, then document signature, then company default
        if (currentUser?.signature) {
            activeSignature = currentUser.signature;
            signerName = currentUser.fullName || `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim();
            signerTitle = currentUser.jobTitle || (currentUser.role === 'admin' ? 'Managing Director' : 'Manager');
        } else if (doc.createdBy?.signature) {
            activeSignature = doc.createdBy.signature;
            signerName = `${doc.createdBy.firstName || ''} ${doc.createdBy.lastName || ''}`.trim();
            signerTitle = doc.createdBy.jobTitle || 'Manager';
        } else if (doc.signature) {
            activeSignature = doc.signature;
            signerName = doc.signerName || '';
            signerTitle = doc.signerTitle || '';
        } else {
            activeSignature = companyInfo?.bossSignature || '';
            signerName = '';
            signerTitle = companyInfo?.bossTitle || 'Authorized Person';
        }
    }

    /* ── doc-type flags ── */
    const isProforma  = doc.invoiceType === 'proforma' || doc.documentType === 'proforma' || (doc.invoiceNumber && (doc.invoiceNumber.startsWith('PI') || doc.invoiceNumber.includes('/PI/')));
    const isEstimate  = !isProforma && (doc.documentType === 'estimate' || (doc.quoteNumber && (doc.quoteNumber.startsWith('EST') || doc.quoteNumber.includes('/EST/'))));
    const isInvoice   = !isProforma && !isEstimate && (!!doc.invoiceNumber || doc.documentType === 'invoice');
    const isQuotation = !isProforma && !isEstimate && !isInvoice;

    const docNumberLabel = isProforma
        ? (lang === 'si' ? 'ප්‍රොෆෝමා ඉන්වොයිස් අංකය' : lang === 'ta' ? 'புரோபார்மா விலைப்பட்டியல் எண்' : 'Proforma Invoice No.')
        : isInvoice
        ? (lang === 'si' ? 'ඉන්වොයිස් අංකය' : lang === 'ta' ? 'விலைப்பட்டியல் எண்' : 'Invoice No.')
        : isEstimate
        ? (lang === 'si' ? 'ඇස්තමේන්තු අංකය' : lang === 'ta' ? 'மதிப்பீடு எண்' : 'Estimate No.')
        : (lang === 'si' ? 'මිල ගණන් අංකය' : lang === 'ta' ? 'விலைப்புள்ளி எண்' : 'Quotation No.');

    let docLabel = t.quotation || 'Quotation';
    if (isEstimate)  docLabel = t.estimate || 'Estimate';
    if (isInvoice)   docLabel = t.invoice || 'Invoice';
    if (isProforma)  docLabel = t.proforma || 'Proforma Invoice';

    /* ── meta ── */
    const docNumber       = doc.proformaNumber || doc.invoiceNumber || doc.quoteNumber || doc.quotationCode || 'N/A';
    const customerName    = doc.customerName  || doc.vehicleOwner || doc.customerSnapshot?.name || 'Customer';
    const customerAddress = doc.customerAddress || doc.billingAddress?.line1 || '';
    const customerPhone   = doc.customerPhone || doc.customerSnapshot?.contactName || '';
    const vehicleNo       = doc.vehicleNo || '';
    let resolvedSalesRep = doc.salesRep || 'Asanka';
    if (typeof resolvedSalesRep === 'object' && resolvedSalesRep !== null) {
        resolvedSalesRep = resolvedSalesRep.fullName || resolvedSalesRep.name || `${resolvedSalesRep.firstName || ''} ${resolvedSalesRep.lastName || ''}`.trim() || 'Asanka';
    }
    if (typeof resolvedSalesRep === 'string' && /^[0-9a-fA-F]{24}$/.test(resolvedSalesRep.trim())) {
        const hexId = resolvedSalesRep.trim();
        if (currentUser && (String(currentUser._id) === hexId || String(currentUser.id) === hexId)) {
            resolvedSalesRep = currentUser.fullName || `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim() || 'Asanka';
        } else if (doc.createdBy && typeof doc.createdBy === 'object' && (String(doc.createdBy._id) === hexId || String(doc.createdBy.id) === hexId)) {
            resolvedSalesRep = doc.createdBy.fullName || `${doc.createdBy.firstName || ''} ${doc.createdBy.lastName || ''}`.trim() || 'Asanka';
        } else if (Array.isArray(doc.editHistory)) {
            const matchEdit = doc.editHistory.find(e => String(e.editedBy) === hexId && e.editedByName);
            if (matchEdit) {
                resolvedSalesRep = matchEdit.editedByName;
            } else {
                resolvedSalesRep = 'Asanka';
            }
        } else {
            resolvedSalesRep = 'Asanka';
        }
    }
    const salesRep        = resolvedSalesRep;
    const branch          = doc.branch    || 'JA-ELA';
    const docDate         = doc.date || doc.invoiceDate || doc.createdAt || new Date();
    const printTimestamp  = fmtPrintTs(new Date());
    const editHistoryList = getDocumentEditHistory(doc);
    const latestEdit = editHistoryList.length > 0 ? editHistoryList[editHistoryList.length - 1] : null;
    const latestEditNumber = editHistoryList.length;

    /* ── effective quick-edited meta ── */
    const customerNameVal    = editedValues.customerName !== undefined ? editedValues.customerName : customerName;
    const customerAddressVal = editedValues.customerAddress !== undefined ? editedValues.customerAddress : customerAddress;
    const customerPhoneVal   = editedValues.customerPhone !== undefined ? editedValues.customerPhone : customerPhone;
    const vehicleNoVal       = editedValues.vehicleNo !== undefined ? editedValues.vehicleNo : vehicleNo;
    const salesRepVal        = editedValues.salesRep !== undefined ? editedValues.salesRep : salesRep;
    const branchVal          = editedValues.branch !== undefined ? editedValues.branch : branch;

    /* ── items & totals ── */
    const items = doc.items || [];
    let subtotal = 0, totalLineDiscount = 0;

    items.forEach(item => {
        const qty      = Number(item.quantity) || 1;
        const rate     = Number(item.unitPrice || item.rate || 0);
        const discRate = Number(item.discount  || 0);
        const discAmt  = rate < 0 ? 0 : (discRate > 0
            ? discRate * qty
            : Number(item.discountAmount || item.lineDiscount ||
                (item.discountPercent ? (qty * rate * item.discountPercent / 100) : 0)));
        subtotal           += qty * rate;
        totalLineDiscount  += discAmt;
    });

    const extraDiscount = Number(doc.discount || doc.totalDiscount || 0);
    const totalDiscount = Math.max(totalLineDiscount, extraDiscount);
    const laborCost     = Number(doc.laborCost || 0);
    const tax           = Number(doc.tax || doc.totalTax || 0);
    const grandTotal    = doc.grandTotal !== undefined
        ? Number(doc.grandTotal)
        : (subtotal + laborCost + tax - totalDiscount);
    const advancePaid   = Number(doc.advanceAmount || doc.amountPaid || 0);
    const balanceDue    = doc.balanceAmount !== undefined
        ? Number(doc.balanceAmount)
        : (doc.balanceDue !== undefined ? Number(doc.balanceDue) : Math.max(0, grandTotal - advancePaid));

    /* ── dynamic trilingual terms & conditions ── */
    const rawPayCond = doc.conditionOfPayments || defaultConditions.conditionOfPayments.en;
    const rawCompWork = doc.completionOfWork || defaultConditions.completionOfWork.en;
    const rawValQuote = doc.validityQuotation || (doc.terms?.paymentTerms || defaultConditions.validityQuotation.en);
    const rawWarCond = doc.warrantyCondition || doc.warrantyInfo || defaultConditions.warrantyCondition.en;

    const dynamicPayCond  = translateCondition('conditionOfPayments', rawPayCond, lang);
    const dynamicCompWork = translateCondition('completionOfWork', rawCompWork, lang);
    const dynamicValQuote = translateCondition('validityQuotation', rawValQuote, lang);
    const dynamicWarCond  = translateCondition('warrantyCondition', rawWarCond, lang);

    const conditionOfPayments = editedValues.conditionOfPayments !== undefined ? editedValues.conditionOfPayments : dynamicPayCond;
    const completionOfWork    = editedValues.completionOfWork    !== undefined ? editedValues.completionOfWork    : dynamicCompWork;
    const validityQuotation   = editedValues.validityQuotation   !== undefined ? editedValues.validityQuotation   : dynamicValQuote;
    const warrantyCondition   = editedValues.warrantyCondition   !== undefined ? editedValues.warrantyCondition   : dynamicWarCond;
    // The Warranty row is printed only when its tick box was on (older documents, with no saved choice,
    // keep printing it). Quotations, estimates and invoices alike.
    const showWarrantyRow     = doc.showWarranty !== false;
    const remarksText         = editedValues.remarks             !== undefined ? editedValues.remarks             : (doc.remarks || doc.notes || '');

    /* ── photo attachments collection ── */
    const allPhotos = [];
    if (doc.numberPlateImage) {
        allPhotos.push({ title: 'Vehicle Number Plate Photo', src: doc.numberPlateImage });
    }
    if (doc.lorryBodyImage) {
        allPhotos.push({ title: 'Vehicle / Lorry Body Condition', src: doc.lorryBodyImage });
    }
    if (Array.isArray(doc.photos)) {
        doc.photos.forEach((src) => {
            if (src && !allPhotos.some(p => p.src === src)) {
                allPhotos.push({ title: `Inspection Photo ${allPhotos.length + 1}`, src });
            }
        });
    }
    if (Array.isArray(doc.inspectionPhotos)) {
        doc.inspectionPhotos.forEach((src) => {
            if (src && !allPhotos.some(p => p.src === src)) {
                allPhotos.push({ title: `Inspection Photo ${allPhotos.length + 1}`, src });
            }
        });
    }

    /* ── QR string ── */
    const qrString = JSON.stringify({
        type: docLabel, number: docNumber, date: fmtDate(docDate),
        customer: customerNameVal, vehicleNo: vehicleNoVal || 'N/A',
        grandTotal, branch: branchVal, sales: salesRepVal,
    });

    /* Terms & conditions split into printable lines (label shown on the first line of each row) */
    const termRows = [];
    if (isQuickEdit) {
        termRows.push({ key: 'all', first: true });
    } else {
        const addRow = (key, label, text, bold) => {
            const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').flatMap(chunkLongLine);
            lines.forEach((line, li) => termRows.push({ key, label, line, bold, first: li === 0, firstRow: termRows.length === 0 }));
        };
        if (!isInvoice) {
            addRow('pay', t.conditionOfPayments || 'Condition of Payments', conditionOfPayments);
            addRow('completion', t.completionOfWork || 'Completion of Work', completionOfWork);
            addRow('validity', `${t.validity || 'Validity'} \u00a0(${isInvoice || isProforma ? 'Invoice' : isEstimate ? 'Estimate' : 'Quotation'})`, validityQuotation);
        }
        if (showWarrantyRow) addRow('warranty', t.warranty || 'Warranty', warrantyCondition);
    }

    /* ─── Multi-page Pagination ─────────────────────────────────────────
       Pages are filled using the REAL heights of every row and section, measured
       from a hidden copy of the document (see measureRef below). Until those
       measurements exist, rough estimates are used. Long item descriptions are
       split line by line across pages, so a page is never left half empty and
       no page grows taller than A4 (which used to create an extra blank page
       in the PDF / print).
    ─────────────────────────────────────────────────────────────────── */
    const headerHeight = showLetterheadHeader ? 115 : 95;
    const metaHeight = latestEdit ? 115 : 95;
    const tableHeaderHeight = 28;

    // Invoices never print ADVANCE PAID / BALANCE DUE (the advance is on its own payment receipt).
    const showAdvanceLines = advancePaid > 0 && !isInvoice;
    const totalsHeight = (showAdvanceLines ? 100 : 70) + 22; // discount row is always shown
    let termsLines = isInvoice ? 1 : 4;
    if (conditionOfPayments) termsLines += Math.max(0, conditionOfPayments.split('\n').length - 1);
    if (warrantyCondition && showWarrantyRow) termsLines += Math.max(0, warrantyCondition.split('\n').length - 1);
    const termsHeight = isInvoice ? Math.max(45, termsLines * 16) : Math.max(85, termsLines * 16);

    const signatureBlockHeight = 135;
    const bottomSectionHeight = totalsHeight + termsHeight + signatureBlockHeight + 15;

    const estimateLineHeight = (line) => Math.max(1, Math.ceil((String(line).length || 1) / 70)) * 16.7;

    const itemMetrics = items.map((it, idx) => {
        const lines = getDescLines(it);
        const m = measured?.items?.[idx];
        if (m && m.lines.length === lines.length && m.head > 0) {
            return { item: it, idx, head: m.head, lines: m.lines, disc: m.disc };
        }
        const sinhalaName = it.productTranslation || it.sinhalaName || '';
        const mainName = it.productName || it.description || 'Line Item';
        return {
            item: it,
            idx,
            head: 16.5 * (sinhalaName && sinhalaName !== mainName ? 1.5 : 1) + 8,
            lines: lines.map(estimateLineHeight),
            disc: getLineAmounts(it).hasDiscount ? 20 : 0,
        };
    });

    const firstPagePad = showLetterheadHeader ? (14 + 12) : (28 * PX_PER_MM + 12);
    const otherPagePad = 16 + 14;
    const SAFETY = 10 + pageSlack;
    const firstLimit = PAGE_BOX_PX - firstPagePad - SAFETY;
    const otherLimit = PAGE_BOX_PX - otherPagePad - SAFETY;

    const H_FIRST_TOP   = measured?.firstTop   || (headerHeight + metaHeight);
    const H_CONT_TOP    = measured?.contTop    || 80;
    const H_THEAD       = (measured?.thead     || 28) + 4; // + table bottom margin
    const H_LABOR       = measured?.labor      || 25;
    const H_TOTALS      = measured?.totals     || (totalsHeight + 30);
    // Terms & conditions are placed line by line, so very long terms continue on the next page
    const termLineH     = termRows.map((r, i) => measured?.termLines?.length === termRows.length ? measured.termLines[i] : (r.key === 'all' ? termsHeight : 19 + (r.first ? 4 : 0)));
    const H_TERMS_WRAP  = measured?.termsWrap  || 18;
    const H_SIGN        = measured?.sign       || (signatureBlockHeight + 20);
    const H_CONT_FOOTER = measured?.contFooter || 30;

    const sumRange = (arr, from, to) => { let t = 0; for (let k = from; k < to; k++) t += arr[k]; return t; };

    const pages = [];
    let cur = null;
    const openPage = () => {
        const isFirstPage = pages.length === 0;
        cur = { isFirstPage, isLastDocPage: false, items: [], hasTable: false, includeLabor: false, blocks: [],
                used: isFirstPage ? H_FIRST_TOP : H_CONT_TOP, limit: isFirstPage ? firstLimit : otherLimit };
    };
    const closePage = () => { pages.push(cur); cur = null; };
    const tableCost = () => (cur.hasTable ? 0 : H_THEAD);
    const addPart = (part) => {
        cur.used += tableCost() + part.h;
        cur.hasTable = true;
        cur.items.push(part);
    };

    openPage();

    itemMetrics.forEach(({ item, idx, head, lines, disc }) => {
        const n = lines.length;
        let from = 0;
        // eslint-disable-next-line no-constant-condition
        while (true) {
            const space = cur.limit - H_CONT_FOOTER - cur.used - tableCost();
            const restH = head + sumRange(lines, from, n) + disc;
            const mkPart = (to, withDisc) => ({
                item, originalIndex: idx, from, to,
                isFirstPart: from === 0, isLastPart: to === n,
                head, lines, disc,
                h: head + sumRange(lines, from, to) + (withDisc ? disc : 0),
            });

            if (restH <= space) {
                addPart(mkPart(n, true));
                break;
            }

            // Does not fit: try to continue a long description on the next page
            let to = from;
            let h = head;
            while (to < n && h + lines[to] <= space) { h += lines[to]; to++; }
            to = Math.min(to, n - 2);                   // leave at least 2 lines for the next page
            const canSplit = n >= 4 && to - from >= 2;  // and keep at least 2 lines on this page

            if (canSplit) {
                addPart(mkPart(to, false));
                closePage();
                openPage();
                from = to;
                continue;
            }

            if (!cur.hasTable) {
                // Already on an empty page and it still cannot be split: place it as it is
                addPart(mkPart(n, true));
                break;
            }

            // Move the whole (rest of the) item to the next page
            closePage();
            openPage();
        }
    });

    // Labor charge row
    if (laborCost > 0) {
        const space = cur.limit - H_CONT_FOOTER - cur.used - tableCost();
        if (H_LABOR > space && cur.hasTable) { closePage(); openPage(); }
        cur.used += tableCost() + H_LABOR;
        cur.hasTable = true;
        cur.includeLabor = true;
    }

    // Totals, remarks, terms and signatures go after the last row.
    // Totals and signature are single blocks; the terms go line by line. Each piece goes on the
    // current page if it fits, so a page is never left half empty and nothing overflows A4.
    // "Yours Faithfully" (signature, seal) + QR come right after the totals, and Condition of Payments /
    // Completion of Work / Validity / Warranty go below them (Dilum, 17 Dec: quotations, estimates, invoices).
    const seq = [
        { type: 'totals', h: H_TOTALS },
        { type: 'sign', h: H_SIGN },
        ...termRows.map((r, i) => ({ type: 'term', i, h: termLineH[i] })),
    ];
    const costOf = (x, onPage) => x.h + (x.type === 'term' && !(onPage.blocks.length && onPage.blocks[onPage.blocks.length - 1].type === 'terms') ? H_TERMS_WRAP : 0);
    seq.forEach((x, k) => {
        const restH = seq.slice(k).reduce((t, y) => t + y.h, 0) + H_TERMS_WRAP;
        const isEmpty = !cur.hasTable && cur.blocks.length === 0;
        const cost = costOf(x, cur);
        const fits = cur.used + restH <= cur.limit || cur.used + cost <= cur.limit - H_CONT_FOOTER;
        if (!fits && !isEmpty) { closePage(); openPage(); }
        cur.used += costOf(x, cur);
        const lastBlock = cur.blocks[cur.blocks.length - 1];
        if (x.type === 'term') {
            if (lastBlock && lastBlock.type === 'terms') lastBlock.to = x.i + 1;
            else cur.blocks.push({ type: 'terms', from: x.i, to: x.i + 1 });
        } else {
            cur.blocks.push({ type: x.type });
        }
    });
    cur.isLastDocPage = true;
    closePage();

    // Photo attachments: at most 6 photos (3 rows of 2) per A4 page, so many photos never overflow a page
    const PHOTOS_PER_PAGE = 6;
    const photoPages = [];
    if (showPhotosInPrint) {
        for (let k = 0; k < allPhotos.length; k += PHOTOS_PER_PAGE) {
            photoPages.push(allPhotos.slice(k, k + PHOTOS_PER_PAGE).map((photo, j) => ({ photo, pIdx: k + j })));
        }
    }
    const totalPrintedPages = pages.length + photoPages.length;

    // Measure the hidden copy after every render (cheap; only updates state when a height really changed)
    useLayoutEffect(() => {
        const root = measureRef.current;
        if (!root) return undefined;
        const run = () => {
            const w = root.offsetWidth;
            if (!w) return; // not displayed (e.g. inside a hidden container) - keep estimates
            const scale = root.getBoundingClientRect().width / w || 1; // ignore CSS zoom/scale of preview modals
            const H = (el) => (el ? el.getBoundingClientRect().height / scale : 0);
            const q = (sel) => root.querySelector(sel);
            const firstTop = H(q('[data-m="firstTop"]'));
            if (!firstTop) return;
            const itemsM = Array.from(root.querySelectorAll('tbody[data-m-item]')).map((tb) => {
                const lines = Array.from(tb.querySelectorAll('[data-desc-line]')).map(H);
                const disc = H(tb.querySelector('tr[data-m-disc]'));
                const total = H(tb);
                return { head: Math.max(0, total - disc - lines.reduce((a, b) => a + b, 0)), lines, disc };
            });
            const next = {
                firstTop,
                contTop: H(q('[data-m="contTop"]')),
                thead: H(q('thead')),
                labor: H(q('tbody[data-m="labor"]')),
                totals: H(q('[data-m="totals"]')),
                termsWrap: Math.max(0, H(q('[data-m="terms"]')) - Array.from(root.querySelectorAll('[data-m="terms"] [data-term-line]')).reduce((t, el) => t + H(el), 0)),
                termLines: Array.from(root.querySelectorAll('[data-m="terms"] [data-term-line]')).map(H),
                sign: H(q('[data-m="sign"]')),
                contFooter: H(q('[data-m="contFooter"]')),
                items: itemsM,
            };
            const key = JSON.stringify(next, (k, v) => (typeof v === 'number' ? Math.round(v * 2) / 2 : v));
            if (key !== measureKeyRef.current) {
                measureKeyRef.current = key;
                setMeasured(next);
            }
        };
        run();
        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(() => run()); // logo / signature images and fonts finishing loading
            ro.observe(root);
        }
        try { window.document?.fonts?.ready?.then(run).catch(() => {}); } catch (_) { /* ignore */ }
        return () => { if (ro) ro.disconnect(); };
    });

    // Start fresh when the document or layout options change
    useEffect(() => { setPageSlack(0); }, [doc?._id, lang, showLetterheadHeader]);

    // Safety net: if any rendered page is still taller than A4, add a little spare room and split again
    useLayoutEffect(() => {
        const els = pageEls.current.slice(0, pages.length).filter(Boolean);
        if (!els.length) return;
        const overflow = els.some((el) => el.offsetHeight > 0 && el.offsetHeight > PAGE_BOX_PX + 3);
        if (overflow && pageSlack < 300) setPageSlack((v) => v + 20);
    });

    /* ── Sub-component Render Helpers ── */
    const renderOfficialHeader = () => (
        <div style={{ borderBottom: '1.5px solid #444', paddingBottom: 8, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ flexShrink: 0, width: 72, marginTop: 2 }}>
                    <img src="/logo.jpg" alt="GLX Logo" crossOrigin="anonymous" style={{ width: '100%', height: 'auto', objectFit: 'contain' }} />
                </div>
                <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 16.5, letterSpacing: 0.4, lineHeight: 1.15, color: '#0f172a' }}>
                        GLX TRUCK BODY ENGINEERS
                    </div>
                    <div style={{ fontSize: 9.5, fontWeight: 500, letterSpacing: 0.6, color: '#475569', marginBottom: 5 }}>
                        ALUMINIUM , STEEL &amp; FREEZER BOX MANUFACTURE
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4, fontSize: 11, lineHeight: 1.55, color: '#334155' }}>
                        <div>
                            No.14,Negambo Road,<br />
                            Thudella,Ja-Ela,<br />
                            Sri Lanka.<br />
                            (11350)
                        </div>
                        <div>
                            No.2020/3L,2,Seeduwa Road,<br />
                            Kotugoda,Ja-Ela.<br />
                            Sri Lanka.<br />
                            (11390)
                        </div>
                        <div style={{ fontSize: 11, lineHeight: 1.6 }}>
                            <div><span style={{ display: 'inline-block', width: 48, fontWeight: 500, color: '#475569' }}>Mobile</span> : 071 6666 888</div>
                            <div><span style={{ display: 'inline-block', width: 48, fontWeight: 500, color: '#475569' }}>Tel</span> : 011 740 4446</div>
                            <div><span style={{ display: 'inline-block', width: 48, fontWeight: 500, color: '#475569' }}>Email</span> : glx.engi@gmail.com</div>
                            <div><span style={{ display: 'inline-block', width: 48, fontWeight: 500, color: '#475569' }}>Web</span> : {companyInfo?.companyWebsite || 'www.glxgroup.lk'}</div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );

    const renderContinuationHeader = (pageNumber, totalPagesCount) => (
        <div style={{ borderBottom: '1.5px solid #0f172a', paddingBottom: 6, marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <img src="/logo.jpg" alt="GLX Logo" crossOrigin="anonymous" style={{ width: 28, height: 28, objectFit: 'contain' }} />
                <div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a', letterSpacing: 0.3, lineHeight: 1.2 }}>
                        GLX TRUCK BODY ENGINEERS
                    </div>
                    <div style={{ fontSize: 9.5, color: '#475569', fontWeight: 500 }}>
                        {docNumberLabel}: <span style={{ fontWeight: 600, color: '#0f172a' }}>{docNumber}</span> &nbsp;|&nbsp; Customer: <span style={{ fontWeight: 600, color: '#0f172a' }}>{customerNameVal}</span> {vehicleNoVal ? ` | Vehicle: ${vehicleNoVal}` : ''}
                    </div>
                </div>
            </div>
            <div style={{ textAlign: 'right', fontSize: 10.5, color: '#334155', fontWeight: 600 }}>
                <span>Page {pageNumber} of {totalPagesCount}</span>
                <div style={{ fontSize: 9.5, color: '#64748b', fontWeight: 400 }}>
                    {fmtDate(docDate)}
                </div>
            </div>
        </div>
    );

    const renderCustomerAndDocMeta = (pageNumber, totalPagesCount) => (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14, fontSize: 12.5 }}>
            {/* Left: Customer Block */}
            <div style={{ maxWidth: '54%', lineHeight: 1.55 }}>
                <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 3, textTransform: 'uppercase', letterSpacing: 0.4, color: '#334155' }}>{t.billTo || 'Customer'}</div>
                {isQuickEdit ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
                        <input
                            type="text"
                            value={customerNameVal}
                            onChange={(e) => setEditedValues(prev => ({ ...prev, customerName: e.target.value }))}
                            placeholder="Customer Name"
                            className="w-full text-xs p-1 border border-blue-300 rounded bg-blue-50/40 font-semibold"
                        />
                        <input
                            type="text"
                            value={customerAddressVal}
                            onChange={(e) => setEditedValues(prev => ({ ...prev, customerAddress: e.target.value }))}
                            placeholder="Customer Address"
                            className="w-full text-xs p-1 border border-blue-300 rounded bg-blue-50/40"
                        />
                        <input
                            type="text"
                            value={customerPhoneVal}
                            onChange={(e) => setEditedValues(prev => ({ ...prev, customerPhone: e.target.value }))}
                            placeholder="Phone Number"
                            className="w-full text-xs p-1 border border-blue-300 rounded bg-blue-50/40"
                        />
                        <input
                            type="text"
                            value={vehicleNoVal}
                            onChange={(e) => setEditedValues(prev => ({ ...prev, vehicleNo: e.target.value }))}
                            placeholder="Vehicle Number (e.g. WP LC - 1757)"
                            className="w-full text-xs p-1 border border-blue-300 rounded bg-blue-50/40 font-bold"
                        />
                    </div>
                ) : (
                    <>
                        <div style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{customerNameVal}</div>
                        {customerAddressVal && <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.45 }}>{customerAddressVal}</div>}
                        {customerPhoneVal   && <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.45 }}>{customerPhoneVal}</div>}
                        {vehicleNoVal && (
                            <div style={{ fontWeight: 600, fontFamily: DOCUMENT_FONT_FAMILY, fontSize: 13, marginTop: 6, color: '#0f172a', letterSpacing: 0.4 }}>
                                {vehicleNoVal}
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Right: Meta Details */}
            <div style={{ textAlign: 'left', minWidth: 230 }}>
                {[
                    [docNumberLabel, docNumber],
                    [t.sales || 'Sales', isQuickEdit ? (
                        <input
                            type="text"
                            value={salesRepVal}
                            onChange={(e) => setEditedValues(prev => ({ ...prev, salesRep: e.target.value }))}
                            className="text-xs p-0.5 border border-blue-300 rounded bg-blue-50/40 w-28"
                        />
                    ) : salesRepVal],
                    [t.branch || 'Branch', isQuickEdit ? (
                        <input
                            type="text"
                            value={branchVal}
                            onChange={(e) => setEditedValues(prev => ({ ...prev, branch: e.target.value }))}
                            className="text-xs p-0.5 border border-blue-300 rounded bg-blue-50/40 w-28"
                        />
                    ) : branchVal],
                    [t.date || 'Date', <>
                        <span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums' }}>{fmtDate(docDate)}</span>
                        {fmtTime(doc.createdAt) && <><br/><span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 11.5 }}>{fmtTime(doc.createdAt)}</span></>}
                    </>],
                ].map(([label, value]) => (
                    <div key={label} style={{ display: 'grid', gridTemplateColumns: '110px 1fr', columnGap: 4, lineHeight: 1.6, fontSize: 12.5 }}>
                        <span style={{ fontWeight: 600, color: '#334155' }}>{label}</span>
                        <span style={{ color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>&nbsp;&nbsp;{value}</span>
                    </div>
                ))}
                {totalPagesCount > 1 && (
                    <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', columnGap: 4, lineHeight: 1.6, fontSize: 12 }}>
                        <span style={{ fontWeight: 600, color: '#334155' }}>Page</span>
                        <span style={{ color: '#0f172a', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>&nbsp;&nbsp;{pageNumber} of {totalPagesCount}</span>
                    </div>
                )}
                {latestEdit && (
                    <div style={{ marginTop: 6, paddingTop: 4, borderTop: '1px dashed #fca5a5' }}>
                        <div 
                            onClick={() => setIsEditLogOpen(true)}
                            style={{ 
                                color: '#dc2626', 
                                fontWeight: 700, 
                                fontSize: 11.5, 
                                lineHeight: 1.5,
                                fontFamily: DOCUMENT_FONT_FAMILY,
                                fontVariantNumeric: 'tabular-nums',
                                cursor: 'pointer'
                            }}
                            title="Click to view complete revision history & audit log"
                        >
                            • {formatEditItem(latestEdit, latestEditNumber)}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );

    // part: which slice of a long description to show on this page ({ from, to, isFirstPart, isLastPart })
    const renderItemRow = (item, originalIdx, part = null) => {
        const { qty, rate, grossAmt, isTradeIn, discAmt, effDiscRate } = getLineAmounts(item);
        const allLines   = getDescLines(item);
        const pFrom      = part ? part.from : 0;
        const pTo        = part ? part.to : allLines.length;
        const isFirstPart = part ? part.isFirstPart : true;
        const isLastPart  = part ? part.isLastPart : true;
        const descLines  = allLines.slice(pFrom, pTo);
        const contdLabel = lang === 'si' ? '(ඉතිරිය)' : lang === 'ta' ? '(தொடர்ச்சி)' : '(contd.)';

        const mainName = item.productName || item.description || 'Line Item';
        const sinhalaName = item.productTranslation || item.sinhalaName || '';
        const title = lang === 'si'
            ? (sinhalaName || mainName)
            : mainName;
        const subtitle = lang === 'si'
            ? (sinhalaName && mainName !== sinhalaName ? mainName : '')
            : (sinhalaName && sinhalaName !== mainName ? sinhalaName : '');
        return (
            <React.Fragment key={`${originalIdx}-${pFrom}`}>
                <tr style={{ verticalAlign: 'top', background: 'transparent' }}>
                    <td style={{ padding: '6px 4px 2px 0', lineHeight: 1.45, background: 'transparent', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                        <div style={{ fontWeight: 500, color: '#0f172a', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                            <span>{title}</span>
                            {!isFirstPart && (
                                <span style={{ color: '#64748b', fontWeight: 500, fontSize: 11, marginLeft: 6 }}>{contdLabel}</span>
                            )}
                            {isFirstPart && isTradeIn && (
                                <span style={{ 
                                    color: '#dc2626', 
                                    fontWeight: 600, 
                                    fontSize: 10.5, 
                                    marginLeft: 6,
                                    background: '#fee2e2',
                                    padding: '1px 5px',
                                    borderRadius: 3
                                }}>
                                    Trade-in (-)
                                </span>
                            )}
                            {isFirstPart && subtitle && (
                                <span style={{ 
                                    color: lang === 'si' ? '#475569' : '#047857', 
                                    fontWeight: 500, 
                                    fontSize: 11.5, 
                                    marginLeft: 6,
                                    wordBreak: 'break-word'
                                }}>
                                    ({subtitle})
                                </span>
                            )}
                        </div>
                        {descLines.length > 0 && (
                            <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'anywhere', fontSize: 11.5, color: '#475569', marginTop: 1 }}>
                                {descLines.map((ln, li) => (
                                    <div key={li} data-desc-line="1">{ln === '' ? '\u00a0' : ln}</div>
                                ))}
                            </div>
                        )}
                    </td>
                    <td style={{ padding: '6px 8px 2px', textAlign: 'right',  fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 12, color: isTradeIn ? '#dc2626' : '#1e293b', fontWeight: isTradeIn ? 600 : 400, background: 'transparent', width: 95, whiteSpace: 'nowrap' }}>{isFirstPart ? fmt(rate) : ''}</td>
                    <td style={{ padding: '6px 8px 2px', textAlign: 'center', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 12, color: '#1e293b', background: 'transparent', width: 55, whiteSpace: 'nowrap' }}>{isFirstPart ? qty : ''}</td>
                    <td style={{ padding: '6px 0   2px 8px', textAlign: 'right',  fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 12, color: isTradeIn ? '#dc2626' : '#1e293b', fontWeight: isTradeIn ? 600 : 400, background: 'transparent', width: 105, whiteSpace: 'nowrap' }}>{isFirstPart ? fmt(grossAmt) : ''}</td>
                </tr>
                {isLastPart && (discAmt > 0 || effDiscRate > 0) && (
                    <tr data-m-disc="1" style={{ color: '#dc2626', background: 'transparent' }}>
                        <td style={{ paddingBottom: 6, paddingRight: 4, color: '#dc2626', fontSize: 11.5, fontWeight: 500, background: 'transparent', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>Discount</td>
                        <td style={{ textAlign: 'right',  fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', padding: '0 8px 6px', color: '#dc2626', fontSize: 11.5, background: 'transparent', width: 95, whiteSpace: 'nowrap' }}>-{fmt(effDiscRate)}</td>
                        <td style={{ textAlign: 'center', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', padding: '0 8px 6px', color: '#dc2626', fontSize: 11.5, background: 'transparent', width: 55, whiteSpace: 'nowrap' }}>{qty}</td>
                        <td style={{ textAlign: 'right',  fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', padding: '0 0 6px 8px', color: '#dc2626', fontSize: 11.5, background: 'transparent', width: 105, whiteSpace: 'nowrap' }}>-{fmt(discAmt)}</td>
                    </tr>
                )}
            </React.Fragment>
        );
    };

    const renderLaborRow = () => (
        <tr style={{ verticalAlign: 'top', background: 'transparent' }}>
            <td style={{ padding: '6px 4px 2px 0', fontWeight: 500, color: '#0f172a', background: 'transparent', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>Labor Charge / Workmanship</td>
            <td style={{ padding: '6px 8px 2px', textAlign: 'right',  fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', color: '#1e293b', background: 'transparent', width: 95, whiteSpace: 'nowrap' }}>{fmt(laborCost)}</td>
            <td style={{ padding: '6px 8px 2px', textAlign: 'center', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', color: '#1e293b', background: 'transparent', width: 55, whiteSpace: 'nowrap' }}>1</td>
            <td style={{ padding: '6px 0   2px 8px', textAlign: 'right',  fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', color: '#1e293b', background: 'transparent', width: 105, whiteSpace: 'nowrap' }}>{fmt(laborCost)}</td>
        </tr>
    );

    const renderItemsTable = (bodies) => (
        <table className="no-zebra print-table" style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: 12.5, marginBottom: 4, background: "transparent" }}>
            <colgroup>
                <col style={{ width: "auto" }} />
                <col style={{ width: 95 }} />
                <col style={{ width: 55 }} />
                <col style={{ width: 105 }} />
            </colgroup>
            <thead>
                <tr style={{ background: "transparent", borderBottom: "1.5px solid #cbd5e1" }}>
                    <th style={{ padding: "6px 4px 6px 0", textAlign: "left", fontWeight: 600, fontSize: 11.5, textTransform: "uppercase", letterSpacing: 0.4, color: "#334155", background: "transparent" }}>
                        {t.description || "DESCRIPTION"}
                    </th>
                    <th style={{ padding: "6px 8px", textAlign: "right", fontWeight: 600, fontSize: 11.5, textTransform: "uppercase", letterSpacing: 0.4, width: 95, color: "#334155", background: "transparent", whiteSpace: "nowrap" }}>
                        {t.rate || "RATE"}
                    </th>
                    <th style={{ padding: "6px 8px", textAlign: "center", fontWeight: 600, fontSize: 11.5, textTransform: "uppercase", letterSpacing: 0.4, width: 55, color: "#334155", background: "transparent", whiteSpace: "nowrap" }}>
                        {t.qty || "QTY"}
                    </th>
                    <th style={{ padding: "6px 0 6px 8px", textAlign: "right", fontWeight: 600, fontSize: 11.5, textTransform: "uppercase", letterSpacing: 0.4, width: 105, color: "#334155", background: "transparent", whiteSpace: "nowrap" }}>
                        {t.amount || "AMOUNT"}
                    </th>
                </tr>
            </thead>
            {bodies}
        </table>
    );

    const renderContinuationFooter = (pageNumber, totalPagesCount) => (
        <div style={{ borderTop: "1px dashed #cbd5e1", paddingTop: 6, marginTop: "auto", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10.5, color: "#64748b" }}>
            <span style={{ fontStyle: "italic", fontWeight: 500 }}>
                {lang === "si" ? "ඊළඟ පිටුවේ අඛණ්ඩව..." : lang === "ta" ? "அடுத்த பக்கத்தில் தொடர்கிறது..." : "Continued on next page..."}
            </span>
            <span style={{ fontWeight: 600, color: "#334155" }}>
                Page {pageNumber} of {totalPagesCount}
            </span>
        </div>
    );

    const renderSubtotalsAndRemarks = () => (
        <div style={{ marginTop: 10, paddingTop: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12, fontSize: 12.5 }}>
            {/* Left: Remarks */}
            {/* Label | colon | text: a long remark wraps under its own first line, not back at the left edge */}
            <div data-remarks="1" style={{ maxWidth: '45%', flex: '1 1 45%', lineHeight: 1.6, display: 'grid', gridTemplateColumns: 'auto 12px minmax(0, 1fr)', columnGap: 4, alignItems: 'start' }}>
                <span style={{ fontWeight: 600, color: '#334155', whiteSpace: 'nowrap' }}>{t.remarks || 'Remarks'}</span>
                <span style={{ fontWeight: 600, color: '#334155' }}>:</span>
                {isQuickEdit ? (
                    <input
                        type="text"
                        value={remarksText}
                        onChange={(e) => setEditedValues(prev => ({ ...prev, remarks: e.target.value }))}
                        placeholder="Add remarks..."
                        className="w-full text-xs p-1 border border-blue-300 rounded bg-blue-50/40"
                    />
                ) : (
                    <span style={{ color: '#1e293b', whiteSpace: 'pre-line', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>{remarksText}</span>
                )}
            </div>

            {/* Right: Totals block, in a small light grey box like the payment receipt (no bold, amounts right-aligned) */}
            <div data-totals-box="1" style={{ minWidth: 260, padding: '5px 10px', background: '#f8fafc', border: '1px solid #e9eef4', borderRadius: 6, fontSize: 12.5, fontWeight: 400, lineHeight: 1.5, WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
                {/* SUB TOTAL */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontWeight: 400, padding: '2px 0', color: '#1e293b' }}>
                    <span>SUB TOTAL</span>
                    <span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{fmt(subtotal + laborCost)}</span>
                </div>
                {/* DISCOUNT: always shown (Dilum, 18 Dec). Red with a minus when there is one, 0.00 otherwise */}
                <div data-discount-row="1" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontWeight: 400, padding: '2px 0', color: totalDiscount > 0 ? '#b91c1c' : '#1e293b' }}>
                    <span>DISCOUNT</span>
                    <span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{totalDiscount > 0 ? '-' + fmt(totalDiscount) : fmt(0)}</span>
                </div>
                {/* GRAND TOTAL: no underline (Dilum removed the double line on 17 Dec) */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontWeight: 600, fontSize: 13, color: '#0f172a', marginTop: 3, borderTop: '1px solid #cbd5e1', paddingTop: 4 }}>
                    <span>GRAND TOTAL</span>
                    <span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', textAlign: 'right', fontSize: 13.5 }}>{fmt(grandTotal)}</span>
                </div>

                {/* Advance Paid & Balance Due (quotations/estimates only, never on invoices) */}
                {showAdvanceLines && (
                    <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontWeight: 400, marginTop: 3, padding: '2px 0', color: '#047857' }}>
                            <span>ADVANCE PAID</span>
                            <span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>-{fmt(advancePaid)}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontWeight: 400, padding: '2px 0', color: '#b91c1c' }}>
                            <span>BALANCE DUE</span>
                            <span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{fmt(balanceDue)}</span>
                        </div>
                    </>
                )}
            </div>
        </div>
    );

    // One printed line of the terms (label + colon only on the first line of each row)
    const renderTermLine = (r, i) => {
        if (r.key === 'all') return <div key="all" data-term-line="1">{renderTermsFull()}</div>;
        return (
            <div key={i} data-term-line="1" style={{ display: 'grid', gridTemplateColumns: '175px 15px 1fr', columnGap: 4, alignItems: 'start', marginTop: r.first && !r.firstRow ? 7 : 0 }}>
                <span style={{ fontWeight: 600, color: '#334155' }}>{r.first ? r.label : ''}</span>
                <span style={{ fontWeight: 600, color: '#334155' }}>{r.first ? ':' : ''}</span>
                <div style={{ fontWeight: 400, color: '#1e293b', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>{r.line === '' ? '\u00a0' : r.line}</div>
            </div>
        );
    };

    const renderTermsAndConditions = (from = 0, to = termRows.length) => (
        <div data-terms-block="1" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #e2e8f0', fontSize: lang === 'en' ? 11.5 : 11, lineHeight: 1.65, marginBottom: 14 }}>
            {termRows.slice(from, to).map((r, k) => renderTermLine(r, from + k))}
        </div>
    );

    // Full terms block with edit boxes (used in Quick Edit mode)
    const renderTermsFull = () => (
        <div style={{ paddingTop: 4, fontSize: lang === 'en' ? 11.5 : 11, lineHeight: 1.65, marginBottom: 14 }}>
            {!isInvoice && (
                <>
                    <div style={{ display: 'grid', gridTemplateColumns: '175px 15px 1fr', gap: '2px 4px', alignItems: 'start' }}>
                        <span style={{ fontWeight: 600, color: '#334155' }}>{t.conditionOfPayments || 'Condition of Payments'}</span>
                        <span style={{ fontWeight: 600, color: '#334155' }}>:</span>
                        <div>
                            {isQuickEdit ? (
                                <textarea
                                    rows={Math.max(2, String(conditionOfPayments || '').split('\n').length)}
                                    value={conditionOfPayments}
                                    onChange={(e) => setEditedValues(prev => ({ ...prev, conditionOfPayments: e.target.value }))}
                                    className="w-full text-xs p-1.5 border border-blue-300 rounded bg-blue-50/40"
                                    style={{ resize: 'vertical', minHeight: 46, lineHeight: 1.5 }}
                                />
                            ) : (
                                <div style={{ whiteSpace: 'pre-line', fontWeight: 400, color: '#1e293b' }}>{conditionOfPayments}</div>
                            )}
                        </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '175px 15px 1fr', gap: '2px 4px', alignItems: 'start', marginTop: 4 }}>
                        <span style={{ fontWeight: 600, color: '#334155' }}>{t.completionOfWork || 'Completion of Work'}</span>
                        <span style={{ fontWeight: 600, color: '#334155' }}>:</span>
                        <div>
                            {isQuickEdit ? (
                                <input
                                    type="text"
                                    value={completionOfWork}
                                    onChange={(e) => setEditedValues(prev => ({ ...prev, completionOfWork: e.target.value }))}
                                    className="w-full text-xs p-1 border border-blue-300 rounded bg-blue-50/40"
                                />
                            ) : (
                                <div style={{ fontWeight: 400, color: '#1e293b' }}>{completionOfWork}</div>
                            )}
                        </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '175px 15px 1fr', gap: '2px 4px', alignItems: 'start', marginTop: 4 }}>
                        <span style={{ fontWeight: 600, color: '#334155' }}>{t.validity || 'Validity'} &nbsp;({isInvoice || isProforma ? 'Invoice' : isEstimate ? 'Estimate' : 'Quotation'})</span>
                        <span style={{ fontWeight: 600, color: '#334155' }}>:</span>
                        <div>
                            {isQuickEdit ? (
                                <input
                                    type="text"
                                    value={validityQuotation}
                                    onChange={(e) => setEditedValues(prev => ({ ...prev, validityQuotation: e.target.value }))}
                                    className="w-full text-xs p-1 border border-blue-300 rounded bg-blue-50/40 font-semibold"
                                />
                            ) : (
                                <div style={{ fontWeight: 400, color: '#1e293b' }}>{validityQuotation}</div>
                            )}
                        </div>
                    </div>
                </>
            )}
            {showWarrantyRow && <div style={{ display: 'grid', gridTemplateColumns: '175px 15px 1fr', gap: '2px 4px', alignItems: 'start', marginTop: 4 }}>
                <span style={{ fontWeight: 600, color: '#334155' }}>{t.warranty || 'Warranty'}</span>
                <span style={{ fontWeight: 600, color: '#334155' }}>:</span>
                <div>
                    {isQuickEdit ? (
                        <textarea
                            rows={Math.max(2, String(warrantyCondition || '').split('\n').length)}
                            value={warrantyCondition}
                            onChange={(e) => setEditedValues(prev => ({ ...prev, warrantyCondition: e.target.value }))}
                            className="w-full text-xs p-1.5 border border-blue-300 rounded bg-blue-50/40"
                            style={{ resize: 'vertical', minHeight: 46, lineHeight: 1.5 }}
                        />
                    ) : (
                        <div style={{ whiteSpace: 'pre-line', fontWeight: 400, color: '#1e293b' }}>{warrantyCondition}</div>
                    )}
                </div>
            </div>}
        </div>
    );

    const renderFooterSignaturesAndQR = (pageNumber, totalPagesCount) => (
        <div data-sign-block="1" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', paddingTop: 8, marginTop: 14, pageBreakInside: 'avoid', breakInside: 'avoid' }}>
            {/* Signature block */}
            <div>
                <div style={{ fontSize: 11.5, fontWeight: 400, marginBottom: 2, color: '#475569' }}>
                    {lang === 'si' ? 'ඔබේ විශ්වාසවන්ත,' : lang === 'ta' ? 'உங்கள் உண்மையுள்ள,' : 'Yours Faithfully,'}
                </div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#0f172a', marginBottom: 16, lineHeight: 1.2 }}>
                    {companyInfo?.companyName || 'GLX INDUSTRIES'} - {branchVal}
                </div>

                {/* Seal + Signature image area */}
                <div style={{ position: 'relative', minHeight: 56, marginTop: 8 }}>
                    {companyInfo?.companySeal && (
                        <img
                            src={companyInfo.companySeal}
                            alt="Official Company Seal"
                            crossOrigin="anonymous"
                            style={{ 
                                position: 'absolute', 
                                bottom: 2, 
                                left: 130, 
                                width: 68, 
                                height: 68, 
                                objectFit: 'contain', 
                                opacity: 0.82, 
                                pointerEvents: 'none', 
                                zIndex: 1 
                            }}
                        />
                    )}
                    {activeSignature ? (
                        <img
                            src={activeSignature}
                            alt="Authorized Signature"
                            crossOrigin="anonymous"
                            style={{ 
                                height: signatureScale === 'large' ? 62 : 48, 
                                maxWidth: 210, 
                                objectFit: 'contain', 
                                marginBottom: 2, 
                                position: 'relative', 
                                zIndex: 2, 
                                display: 'block' 
                            }}
                        />
                    ) : (
                        <div style={{ height: 40 }} />
                    )}
                    {/* Dotted signature line */}
                    <div style={{ fontSize: 14, letterSpacing: 1, color: '#94a3b8', lineHeight: 0.8 }}>
                        ............................................................
                    </div>
                </div>
                <div style={{ fontSize: 11.5, color: '#334155', marginTop: 4, fontWeight: 500 }}>
                    {signerName ? (
                        <span>
                            <strong style={{ fontWeight: 600, color: '#0f172a' }}>{signerName}</strong> &nbsp;—&nbsp; {signerTitle || (lang === 'si' ? 'බලයලත් නිලධාරී' : 'Authorized Person')}
                        </span>
                    ) : (
                        <span>
                            {t.authorizedSignature || (lang === 'si' ? 'බලයලත් නිලධාරී' : 'Authorized Person')}
                            {signerTitle ? ` (${signerTitle})` : ''}
                        </span>
                    )}
                </div>

                {/* Print timestamp in RED font + Page indicator */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 14 }}>
                    <div style={{ fontSize: 10, color: '#dc2626', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>
                        Printed at &nbsp;&nbsp;&nbsp;&nbsp; {printTimestamp}
                    </div>
                    {totalPagesCount > 1 && (
                        <div style={{ fontSize: 10, color: '#64748b', fontWeight: 600 }}>
                            (Page {pageNumber} of {totalPagesCount})
                        </div>
                    )}
                </div>
            </div>

            {/* QR Code */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <QRCodeSVG value={qrString} size={110} level="M" />
            </div>
        </div>
    );

    const hasEdits = Object.keys(editedValues).length > 0;

    const handleSaveDocumentChanges = async () => {
        setIsSavingTerms(true);
        try {
            if (isInvoice) {
                if (currentUser?.role !== 'admin') {
                    toast.error('Only administrators are authorized to save edits on invoices');
                    setIsSaveConfirmOpen(false);
                    return;
                }
                const updatePayload = {
                    ...editedValues,
                };
                const { data: res } = await api.put(`/invoices/${doc._id}`, updatePayload);
                toast.success(`Invoice ${docNumber} changes saved successfully!`);
                qc.invalidateQueries({ queryKey: ['invoice', doc._id] });
                qc.invalidateQueries({ queryKey: ['invoice'] });
                qc.invalidateQueries({ queryKey: ['invoices'] });
                if (res.data) {
                    Object.assign(doc, res.data);
                }
            } else {
                // Quotation / Estimate
                const updatePayload = {
                    ...editedValues,
                };
                const { data: res } = await api.put(`/crm/quotations/${doc._id}`, updatePayload);
                toast.success(`${isEstimate ? 'Estimate' : 'Quotation'} ${docNumber} changes saved successfully!`);
                qc.invalidateQueries({ queryKey: ['quotation', doc._id] });
                qc.invalidateQueries({ queryKey: ['quotations'] });
                if (res.data) {
                    Object.assign(doc, res.data);
                }
            }
            setEditedValues({});
            setIsSaveConfirmOpen(false);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save changes');
        } finally {
            setIsSavingTerms(false);
        }
    };

    /* ── inline print styles ── */
    const printStyles = `
        @page {
            size: A4 portrait;
            margin: 0.25in;
        }
        @media screen {
            .print-page {
                background: #fff;
                box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.08), 0 2px 4px -1px rgba(0, 0, 0, 0.04);
                border: 1px solid #e2e8f0;
                margin-bottom: 24px;
                box-sizing: border-box;
                min-width: 760px !important;
            }
        }
        @media print {
            html, body {
                margin: 0 !important;
                padding: 0 !important;
                background: #fff !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
            }
            .no-print { display: none !important; }
            .print-page {
                width: 100% !important;
                max-width: 100% !important;
                min-height: calc(297mm - 0.5in) !important;
                padding: 10px 14px !important;
                margin: 0 auto !important;
                box-sizing: border-box !important;
                box-shadow: none !important;
                border: none !important;
                page-break-after: always !important;
                break-after: page !important;
            }
            .print-page:last-child {
                page-break-after: avoid !important;
                break-after: avoid !important;
            }
            .print-container table,
            .print-page table,
            table.print-table {
                background-color: transparent !important;
                background: transparent !important;
                table-layout: fixed !important;
                width: 100% !important;
            }
            .print-container table td,
            .print-page table td,
            table.print-table td {
                word-break: break-word !important;
                overflow-wrap: anywhere !important;
            }
            .print-container table tbody tr,
            .print-page table tbody tr,
            table.print-table tbody tr,
            .print-container table tbody tr td,
            .print-page table tbody tr td {
                background-color: transparent !important;
                background: transparent !important;
            }
            input, textarea { border: none !important; background: transparent !important; box-shadow: none !important; resize: none !important; }
        }
        /* Ensure on-screen preview also has pure transparent/white rows without blue stripes */
        .print-container table tbody tr,
        .print-page table tbody tr,
        table.print-table tbody tr {
            background-color: transparent !important;
            background: transparent !important;
        }
    `;

    return (
        <div style={{ fontFamily: DOCUMENT_FONT_FAMILY, color: '#1e293b', background: '#fff', width: '100%', maxWidth: 'calc(210mm - 0.5in)', margin: '0 auto', fontSize: 12.5 }}>
            <style>{printStyles}</style>

            {/* ── Toolbar (no-print) ── */}
            {!hideToolbar && (
                <div className="no-print" style={{ marginBottom: 12, padding: '10px 14px', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, fontSize: 12 }}>
                    {/* Left: Language switcher */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 600, color: '#475569' }}>Language / භාෂාව:</span>
                        <div style={{ display: 'inline-flex', border: '1px solid #cbd5e1', borderRadius: 8, background: '#fff', overflow: 'hidden' }}>
                            {['en','si','ta'].map(l => (
                                <button key={l} type="button" onClick={() => setLang(l)} style={{
                                    padding: '4px 11px', border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 11.5,
                                    background: lang === l ? '#0284c7' : 'transparent',
                                    color: lang === l ? '#fff' : '#374151',
                                    borderRadius: 0,
                                    transition: 'all 0.15s'
                                }}>
                                    {l === 'en' ? 'English' : l === 'si' ? 'සිංහල' : 'தமிழ்'}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Right: Quick Edit, Letterhead toggle, Photo toggle */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        {/* Quick Edit toggle */}
                        <button 
                            type="button" 
                            onClick={() => setIsQuickEdit(e => !e)}
                            style={{
                                padding: '4px 10px',
                                borderRadius: 7,
                                fontWeight: 600,
                                fontSize: 11.5,
                                cursor: 'pointer',
                                background: isQuickEdit ? '#2563eb' : '#fff',
                                color: isQuickEdit ? '#fff' : '#1d4ed8',
                                border: '1px solid #93c5fd',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                boxShadow: isQuickEdit ? '0 1px 2px rgba(0,0,0,0.1)' : 'none'
                            }}
                            title="Quick-edit text, conditions, remarks before printing or downloading"
                        >
                            {isQuickEdit ? '✓ Done Editing' : '✏️ Quick Edit Mode'}
                        </button>

                        {hasEdits && (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <button
                                    type="button"
                                    disabled={isSavingTerms}
                                    onClick={() => setIsSaveConfirmOpen(true)}
                                    style={{
                                        padding: '4px 11px',
                                        borderRadius: 7,
                                        fontWeight: 700,
                                        fontSize: 11.5,
                                        cursor: 'pointer',
                                        background: '#16a34a',
                                        color: '#fff',
                                        border: '1px solid #15803d',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 5,
                                        boxShadow: '0 1px 2px rgba(0,0,0,0.12)'
                                    }}
                                    title="Save modified terms & details to database"
                                >
                                    💾 {isSavingTerms ? 'Saving...' : 'Save Changes'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setEditedValues({})}
                                    style={{
                                        padding: '4px 9px',
                                        borderRadius: 7,
                                        fontWeight: 600,
                                        fontSize: 11,
                                        cursor: 'pointer',
                                        background: '#fee2e2',
                                        color: '#991b1b',
                                        border: '1px solid #fca5a5'
                                    }}
                                    title="Reset all in-place edits to original"
                                >
                                    ↺ Reset
                                </button>
                            </div>
                        )}

                        {allPhotos.length > 0 && (
                            <button type="button" onClick={() => setShowPhotos(p => !p)} style={{
                                padding: '4px 10px', borderRadius: 7, fontWeight: 600, fontSize: 11, cursor: 'pointer',
                                background: showPhotosInPrint ? '#e0e7ff' : '#f3f4f6',
                                color: showPhotosInPrint ? '#3730a3' : '#6b7280',
                                border: '1px solid #cbd5e1'
                            }}>
                                📷 {showPhotosInPrint ? `Hide Photos (${allPhotos.length})` : `Show Photos (${allPhotos.length})`}
                            </button>
                        )}

                        {editHistoryList.length > 0 && (
                            <button 
                                type="button" 
                                onClick={() => setIsEditLogOpen(true)}
                                style={{
                                    padding: '4px 10px', 
                                    borderRadius: 7, 
                                    fontWeight: 700, 
                                    fontSize: 11, 
                                    cursor: 'pointer',
                                    background: '#fef2f2', 
                                    color: '#b91c1c',
                                    border: '1px solid #fca5a5',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4
                                }}
                                title="View complete revision history & audit log"
                            >
                                📜 Edit Log ({editHistoryList.length})
                            </button>
                        )}

                        {/* Letterhead Header Toggle */}
                        <button type="button" onClick={() => setShowLH(p => !p)} style={{
                            padding: '4px 12px', borderRadius: 7, fontWeight: 600, fontSize: 11, cursor: 'pointer', border: '1px solid #cbd5e1',
                            background: !showLetterheadHeader ? '#b45309' : '#fff',
                            color: !showLetterheadHeader ? '#fff' : '#374151',
                        }}>
                            {!showLetterheadHeader ? '✓ Without Header (Pre-printed)' : 'With Header (Letterhead)'}
                        </button>

                        {/* Signature Scale Button */}
                        <button 
                            type="button" 
                            onClick={() => setSignatureScale(s => s === 'large' ? 'standard' : 'large')} 
                            style={{
                                padding: '4px 10px', 
                                borderRadius: 7, 
                                fontWeight: 600, 
                                fontSize: 11, 
                                cursor: 'pointer', 
                                border: '1px solid #cbd5e1',
                                background: signatureScale === 'large' ? '#e0f2fe' : '#fff',
                                color: signatureScale === 'large' ? '#0369a1' : '#374151',
                            }}
                            title="Toggle signature size (Standard 72px / Large 88px)"
                        >
                            ✍️ Sig: {signatureScale === 'large' ? 'Large' : 'Standard'}
                        </button>

                        {/* Signer Switcher */}
                        {currentUser?.signature && (
                            <button
                                type="button"
                                onClick={() => setSignerChoice(c => c === 'company' ? 'auto' : 'company')}
                                style={{
                                    padding: '4px 10px',
                                    borderRadius: 7,
                                    fontWeight: 600,
                                    fontSize: 11,
                                    cursor: 'pointer',
                                    border: '1px solid #cbd5e1',
                                    background: signerChoice !== 'company' ? '#dcfce7' : '#fff',
                                    color: signerChoice !== 'company' ? '#15803d' : '#4b5563',
                                }}
                            >
                                👤 {signerChoice !== 'company' ? `Signed: ${currentUser.firstName || 'My Sig'}` : 'Signed: Company'}
                            </button>
                        )}
                    </div>

                    {isQuickEdit && (
                        <div style={{ width: '100%', padding: '6px 10px', background: '#eff6ff', border: '1px dashed #93c5fd', borderRadius: 6, fontSize: 11, color: '#1e40af' }}>
                            ✏️ <strong>Quick Edit Active:</strong> You can edit Customer info, Vehicle No, Remarks, and Terms &amp; Conditions inline below.
                        </div>
                    )}
                </div>
            )}

            {/* ══════════════════════════════════════════════════
                PRINTABLE ROOT AREA (Multi-Page Supported)
            ══════════════════════════════════════════════════ */}
            {/* Hidden copy used only to measure real heights for page splitting (never printed) */}
            <div className="no-print" aria-hidden="true" style={{ height: 0, overflow: 'hidden', position: 'relative', pointerEvents: 'none' }}>
                <div
                    ref={measureRef}
                    style={{ visibility: 'hidden', width: '100%', maxWidth: 'calc(210mm - 0.5in)', minWidth: 760, padding: '0 18px', boxSizing: 'border-box' }}
                >
                    <div data-m="firstTop" style={{ display: 'flow-root' }}>
                        {showLetterheadHeader && renderOfficialHeader()}
                        {renderCustomerAndDocMeta(1, 2)}
                    </div>
                    <div data-m="contTop" style={{ display: 'flow-root' }}>
                        {renderContinuationHeader(2, 2)}
                    </div>
                    {renderItemsTable(
                        <>
                            {items.map((it, idx) => (
                                <tbody key={idx} data-m-item={idx}>{renderItemRow(it, idx)}</tbody>
                            ))}
                            {laborCost > 0 && <tbody data-m="labor">{renderLaborRow()}</tbody>}
                        </>
                    )}
                    <div data-m="totals" style={{ display: 'flow-root' }}>{renderSubtotalsAndRemarks()}</div>
                    <div data-m="sign" style={{ display: 'flow-root' }}>{renderFooterSignaturesAndQR(2, 2)}</div>
                    <div data-m="terms" style={{ display: 'flow-root' }}>{renderTermsAndConditions(0, termRows.length)}</div>
                    <div data-m="contFooter" style={{ display: 'flow-root' }}>
                        {renderContinuationFooter(1, 2)}
                    </div>
                </div>
            </div>

            <div ref={ref} className="print-root-container">

                {/* ──────────────────────────────────────────────
                    PAGINATED DOCUMENT (Multi-page supported)
                ────────────────────────────────────────────── */}
                {pages.map((p, pageIdx) => (
                    <div 
                        key={pageIdx}
                        ref={(el) => { pageEls.current[pageIdx] = el; }}
                        className="print-page print-container" 
                        style={{ 
                            background: "#fff", 
                            padding: p.isFirstPage 
                                ? (showLetterheadHeader ? "14px 18px 12px 18px" : "28mm 18px 12px 18px") 
                                : "16px 18px 14px 18px", 
                            width: "100%",
                            maxWidth: "calc(210mm - 0.5in)",
                            minHeight: "calc(297mm - 0.5in)",
                            boxSizing: "border-box",
                            margin: pageIdx > 0 ? "24px auto 0 auto" : "0 auto",
                            display: "flex",
                            flexDirection: "column",
                            justifyContent: "flex-start",
                            position: "relative"
                        }}
                    >
                        <div>
                            {/* 1. Header: Full letterhead on Page 1 (if toggled on), or compact continuation header on Page 2+ */}
                            {p.isFirstPage ? (
                                showLetterheadHeader && renderOfficialHeader()
                            ) : (
                                renderContinuationHeader(pageIdx + 1, totalPrintedPages)
                            )}

                            {/* 2. Customer & Document Meta on Page 1 */}
                            {p.isFirstPage && renderCustomerAndDocMeta(pageIdx + 1, totalPrintedPages)}

                            {/* 3. Items Table if this page has items */}
                            {(p.items.length > 0 || p.includeLabor) && renderItemsTable(
                                <tbody style={{ background: "transparent" }}>
                                    {p.items.map((part) => renderItemRow(part.item, part.originalIndex, part))}
                                    {p.includeLabor && laborCost > 0 && renderLaborRow()}
                                </tbody>
                            )}

                            {/* 4. Bottom Section (Totals, then Signatures & Seal + QR, then Terms) */}
                            {p.blocks.map((blk, bi) => (
                                <div key={bi} style={{ display: 'flow-root' }}>
                                    {blk.type === 'totals' && renderSubtotalsAndRemarks()}
                                    {blk.type === 'terms' && renderTermsAndConditions(blk.from, blk.to)}
                                    {blk.type === 'sign' && renderFooterSignaturesAndQR(pageIdx + 1, totalPrintedPages)}
                                </div>
                            ))}
                        </div>

                        {/* Continuation footer only for intermediate pages */}
                        {!p.isLastDocPage && renderContinuationFooter(pageIdx + 1, totalPrintedPages)}
                    </div>
                ))}
                {/* ──────────────────────────────────────────────
                    PAGE 2: Vehicle & Inspection Photo Attachments
                    (Rendered only if photos exist and not hidden)
                ────────────────────────────────────────────── */}
                {photoPages.map((photoChunk, photoPageIdx) => (
                    <div 
                        key={`photos-${photoPageIdx}`}
                        className="print-page print-container photo-page" 
                        style={{ 
                            background: '#fff', 
                            padding: '16px 20px', 
                            width: '100%',
                            maxWidth: 'calc(210mm - 0.5in)',
                            minHeight: 'calc(297mm - 0.5in)',
                            boxSizing: 'border-box',
                            margin: '20px auto 0 auto',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            fontFamily: DOCUMENT_FONT_FAMILY
                        }}
                    >
                        <div>
                            {/* Page 2 Header */}
                            <div style={{ borderBottom: '1.5px solid #cbd5e1', paddingBottom: 8, marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                <div>
                                    <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: 0.4, color: '#0f172a' }}>
                                        {companyInfo?.companyName || 'GLX TRUCK BODY ENGINEERS'}
                                    </div>
                                    <div style={{ fontSize: 10.5, fontWeight: 600, color: '#2563eb', textTransform: 'uppercase', letterSpacing: 0.6 }}>
                                        VEHICLE VERIFICATION &amp; INSPECTION PHOTO ATTACHMENTS
                                    </div>
                                </div>
                                <div style={{ textAlign: 'right', fontSize: 11, color: '#475569', lineHeight: 1.5, fontVariantNumeric: 'tabular-nums' }}>
                                    <div><strong>{docNumberLabel}:</strong> {docNumber}</div>
                                    <div><strong>Date:</strong> {fmtDate(docDate)}</div>
                                    {latestEdit && (
                                        <div style={{ marginTop: 2 }}>
                                            <div 
                                                onClick={() => setIsEditLogOpen(true)}
                                                style={{ color: '#dc2626', fontWeight: 600, fontSize: 10.5, fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', cursor: 'pointer' }}
                                                title="Click to view complete revision history & audit log"
                                            >
                                                • {formatEditItem(latestEdit, latestEditNumber)}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Customer & Vehicle Info Strip - Clean Formal Document Style */}
                            <div style={{ 
                                display: 'flex', 
                                justifyContent: 'space-between', 
                                alignItems: 'center', 
                                paddingBottom: 8, 
                                marginBottom: 14, 
                                borderBottom: '1px solid #e2e8f0', 
                                fontSize: 11.5 
                            }}>
                                <div>
                                    <span style={{ color: '#64748b', fontWeight: 500 }}>Customer: </span>
                                    <strong style={{ color: '#0f172a', fontWeight: 600 }}>{customerNameVal}</strong>
                                </div>
                                {vehicleNoVal && (
                                    <div>
                                        <span style={{ color: '#64748b', fontWeight: 500 }}>Vehicle No: </span>
                                        <strong style={{ fontFamily: DOCUMENT_FONT_FAMILY, color: '#0f172a', fontWeight: 600, fontSize: 12, letterSpacing: 0.4 }}>{vehicleNoVal}</strong>
                                    </div>
                                )}
                            </div>

                            {/* Photos Grid */}
                            <div style={{ 
                                display: 'grid', 
                                gridTemplateColumns: allPhotos.length === 1 ? '1fr' : 'repeat(2, 1fr)', 
                                gap: 16 
                            }}>
                                {photoChunk.map(({ photo, pIdx }) => (
                                    <div key={pIdx} style={{ 
                                        background: '#fff', 
                                        border: '1px solid #cbd5e1', 
                                        borderRadius: 6, 
                                        padding: 8, 
                                        textAlign: 'center',
                                        pageBreakInside: 'avoid',
                                        display: 'flex',
                                        flexDirection: 'column'
                                    }}>
                                        <div style={{ 
                                            fontSize: 11, 
                                            fontWeight: 700, 
                                            color: '#1e293b', 
                                            textTransform: 'uppercase', 
                                            paddingBottom: 6, 
                                            marginBottom: 6,
                                            borderBottom: '1px solid #f1f5f9',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between'
                                        }}>
                                            <span>{photo.title}</span>
                                            <span style={{ fontSize: 9.5, color: '#64748b', fontWeight: 600 }}>#{pIdx + 1}</span>
                                        </div>
                                        <div style={{ 
                                            height: allPhotos.length <= 2 ? 320 : 210, 
                                            display: 'flex', 
                                            alignItems: 'center', 
                                            justifyContent: 'center', 
                                            background: '#f8fafc', 
                                            borderRadius: 6, 
                                            overflow: 'hidden',
                                            border: '1px solid #f1f5f9'
                                        }}>
                                            <img 
                                                src={photo.src} 
                                                alt={photo.title} 
                                                crossOrigin="anonymous"
                                                style={{ 
                                                    maxHeight: '100%', 
                                                    maxWidth: '100%', 
                                                    objectFit: 'contain' 
                                                }} 
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Page 2 Footer */}
                        <div style={{ marginTop: 'auto', paddingTop: 16, borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10.5, color: '#64748b' }}>
                            <div>
                                Printed at &nbsp;<span style={{ color: '#dc2626', fontWeight: 600 }}>{printTimestamp}</span> &nbsp;|&nbsp; GLX TRUCK BODY ENGINEERS ({branchVal})
                            </div>
                            <div style={{ fontWeight: 600 }}>
                                Page {pages.length + photoPageIdx + 1} of {totalPrintedPages} (Attachments)
                            </div>
                        </div>
                    </div>
                ))}

            </div>{/* /print-root-container */}

            <ConfirmDialog
                isOpen={isSaveConfirmOpen}
                title={`Save Changes to ${docLabel} ${docNumber}`}
                message={`Are you sure you want to save the modified Terms & Conditions / details to ${docLabel} ${docNumber}? This will be recorded in the revision history.`}
                confirmLabel={isSavingTerms ? "Saving..." : "Confirm & Save"}
                cancelLabel="Cancel"
                confirmVariant="primary"
                onConfirm={handleSaveDocumentChanges}
                onClose={() => setIsSaveConfirmOpen(false)}
            />

            <DocumentEditLogModal
                isOpen={isEditLogOpen}
                onClose={() => setIsEditLogOpen(false)}
                document={doc}
            />
        </div>
    );
});

DocumentPrintView.displayName = 'DocumentPrintView';
export default DocumentPrintView;