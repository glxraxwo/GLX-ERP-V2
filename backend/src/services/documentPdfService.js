import PdfPrinter from 'pdfkit-table';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import QRCode from 'qrcode';
import { enrichPaymentWithDocumentDetails } from '../utils/paymentEnrichment.js';
import { toDateStr, APP_TIME_ZONE } from '../utils/localDate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOGO_PATH = path.join(__dirname, '../assets/logo.jpg');

/* ─── Helpers ────────────────────────────────────────────────────────── */
const fmtNum = (num, min = 2, max = 2) => {
    if (num === null || num === undefined || isNaN(num)) return '0.00';
    return Number(num).toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
};

const fmtDate = (dateStr) => {
    if (!dateStr) return '—';
    try {
        // Sri Lanka day, whatever time zone the server runs in
        const day = toDateStr(dateStr);
        if (!day) return String(dateStr);
        const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const [y, m, dd] = day.split('-');
        return `${dd}/${months[Number(m) - 1]}/${y}`;
    } catch { return String(dateStr); }
};

const fmtTime = (dateStr) => {
    if (!dateStr) return '';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) return '';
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
        const time = d.toLocaleTimeString('en-US', {
            hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZone: APP_TIME_ZONE
        });
        return `${fmtDate(d)}    ${time.replace(/\s/g, '')}`;
    } catch { return new Date().toLocaleString(); }
};

const convertNumberToWords = (amount) => {
    const num = Math.floor(Math.abs(amount || 0));
    if (num === 0) return 'Zero Rupees';
    const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
        'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    const inWords = (n) => {
        if (n < 20) return a[n];
        if (n < 100) return b[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + a[n % 10] : '');
        if (n < 1000) return inWords(Math.floor(n / 100)) + ' Hundred' + (n % 100 !== 0 ? ' and ' + inWords(n % 100) : '');
        if (n < 100000) return inWords(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 !== 0 ? ' ' + inWords(n % 1000) : '');
        if (n < 10000000) return inWords(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 !== 0 ? ' ' + inWords(n % 100000) : '');
        return inWords(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 !== 0 ? ' ' + inWords(n % 10000000) : '');
    };

    const cents = Math.round(((amount || 0) - num) * 100);
    let words = `Sri Lankan Rupees ${inWords(num)}`;
    if (cents > 0) {
        words += ` and ${inWords(cents)} Cents`;
    }
    return words + ' Only';
};

/**
 * Renders the official GLX company letterhead matching media_1793119480998_7033f283.png
 */
const drawOfficialHeader = (pdfDoc, settings = null, isFullHeightLogo = false) => {
    // 1. Logo
    // Logo height (60pt) spans exactly from top of company title (y=24) to line 3 of address "Sri Lanka." (y=84)
    const logoW = isFullHeightLogo ? 60 : 54;
    const logoH = isFullHeightLogo ? 60 : 54;
    const textX = isFullHeightLogo ? 106 : 100;

    if (fs.existsSync(LOGO_PATH)) {
        try {
            pdfDoc.image(LOGO_PATH, 36, 24, { width: logoW, height: logoH, fit: [logoW, logoH] });
        } catch (e) {
            // fallback if image fail
        }
    }

    // 2. Company Title & Subtitle
    pdfDoc.fillColor('#000000').font('Helvetica-Bold').fontSize(14.5)
        .text('GLX TRUCK BODY ENGINEERS', textX, 24, { characterSpacing: 0.3 });
    pdfDoc.fillColor('#333333').font('Helvetica-Bold').fontSize(8)
        .text('ALUMINIUM, STEEL & FREEZER BOX MANUFACTURE', textX, 42, { characterSpacing: 0.5 });

    // 3. 3-Column Address Block
    const colY = 56;
    const col1X = textX;
    const col2X = isFullHeightLogo ? 252 : 248;
    const col3X = isFullHeightLogo ? 400 : 398;

    pdfDoc.fillColor('#222222').font('Helvetica').fontSize(7.5).lineGap(2);

    pdfDoc.text('No.14, Negambo Road,\nThudella, Ja-Ela,\nSri Lanka.\n(11350)', col1X, colY, { width: 135 });
    pdfDoc.text('No.2020/3L, 2, Seeduwa Road,\nKotugoda, Ja-Ela.\nSri Lanka.\n(11390)', col2X, colY, { width: 135 });
    const webVal = settings?.companyWebsite || 'www.glxgroup.lk';
    pdfDoc.text(`Mobile : 071 6666 888\nTel        : 011 740 4446\nEmail   : glx.engi@gmail.com\nWeb     : ${webVal}`, col3X, colY, { width: 160 });

    pdfDoc.lineGap(0);

    // 4. Horizontal Divider Line
    const dividerY = isFullHeightLogo ? 104 : 102;
    pdfDoc.moveTo(36, dividerY).lineTo(pdfDoc.page.width - 36, dividerY).lineWidth(1.5).strokeColor('#333333').stroke();
};

/**
 * Generate a professional, clean A4 PDF buffer for any Quotation, Estimate, or Invoice.
 * 100% Matches GLX Physical Print Letterhead.
 */
export const generateDocumentPDF = async ({ doc, docType = 'quotation', settings = null }) => {
    return new Promise((resolve, reject) => {
        try {
            const pdfDoc = new PdfPrinter({
                margin: 36,
                size: 'A4',
                layout: 'portrait',
                info: {
                    Title: `${docType.toUpperCase()} - ${doc.quotationCode || doc.quoteNumber || doc.invoiceNumber || 'Document'}`,
                    Author: 'GLX TRUCK BODY ENGINEERS',
                    Subject: `${docType.toUpperCase()}`,
                }
            });

            const buffers = [];
            pdfDoc.on('data', buffers.push.bind(buffers));
            pdfDoc.on('end', () => resolve(Buffer.concat(buffers)));
            pdfDoc.on('error', reject);

            const isProforma = docType === 'proforma' || doc.invoiceType === 'proforma' || (doc.invoiceNumber && doc.invoiceNumber.startsWith('PI'));
            const isEstimate = !isProforma && (docType === 'estimate' || (doc.quoteNumber && doc.quoteNumber.startsWith('EST')));
            const isInvoice = !isProforma && !isEstimate && (docType === 'invoice' || !!doc.invoiceNumber);
            const docTitle = isInvoice ? 'INVOICE' : (isProforma ? 'PROFORMA INVOICE' : (isEstimate ? 'ESTIMATE' : 'QUOTATION'));

            const docNumberLabel = isInvoice ? 'Invoice No.' : (isEstimate ? 'Estimate No.' : (isProforma ? 'Proforma No.' : 'Quotation No.'));
            const docCode = doc.quotationCode || doc.quoteNumber || doc.invoiceNumber || doc.proformaNumber || 'DOC-001';

            const custName = doc.customerName || doc.customerSnapshot?.name || doc.customerId?.displayName || doc.customerId?.companyName || 'Valued Customer';
            const custPhone = doc.customerPhone || doc.customerSnapshot?.phone || doc.customerId?.primaryContact?.phone || doc.customerId?.primaryContact?.mobile || '—';
            const custAddress = doc.customerAddress || doc.billingAddress?.line1 || doc.customerId?.billingAddress?.line1 || '—';
            const vehicleNo = doc.vehicleNo || '—';
            const vehicleModel = doc.vehicleModel || '—';
            const jobCaption = doc.jobCaption || '—';
            const salesRep = doc.salesRep || doc.salesRepId?.name || 'Asanka';
            const branch = doc.branch || 'JA-ELA';
            const rawDate = doc.date || doc.invoiceDate || doc.createdAt || new Date();
            const docDateStr = fmtDate(rawDate);
            const docTimeStr = fmtTime(rawDate);
            const printTimestamp = fmtPrintTs();

            // ── 1. Official Header ───────────────────────────────────────────
            drawOfficialHeader(pdfDoc, settings);

            // Document Title Banner matching quotation/invoice style
            pdfDoc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a')
                .text(docTitle, 36, 93, { align: 'center', characterSpacing: 1.5 });

            // ── 2. Meta Info (Customer Left vs Document Details Right) ────────
            const metaY = 114;

            // Left Column: Customer details
            pdfDoc.font('Helvetica-Bold').fontSize(9).fillColor('#000000').text('BILL TO / CUSTOMER', 36, metaY);
            pdfDoc.font('Helvetica-Bold').fontSize(10).fillColor('#000000').text(custName, 36, metaY + 14, { width: 280 });
            
            let curY = pdfDoc.y + 2;
            if (custAddress && custAddress !== '—') {
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#222222').text(custAddress, 36, curY, { width: 280 });
                curY = pdfDoc.y + 2;
            }
            if (custPhone && custPhone !== '—') {
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#222222').text(custPhone, 36, curY);
                curY = pdfDoc.y + 2;
            }
            if (vehicleNo && vehicleNo !== '—') {
                pdfDoc.font('Helvetica-Bold').fontSize(9.5).fillColor('#000000').text(vehicleNo, 36, curY);
                curY = pdfDoc.y + 2;
            }
            if (jobCaption && jobCaption !== '—') {
                pdfDoc.font('Helvetica').fontSize(8).fillColor('#444444').text(`Job: ${jobCaption}`, 36, curY, { width: 280 });
                curY = pdfDoc.y + 2;
            }

            // Right Column: Document Details
            const rightX = 350;
            const rightWidth = pdfDoc.page.width - 36 - rightX;
            let metaRightY = metaY;

            const renderMetaRow = (label, val, subVal = '') => {
                pdfDoc.font('Helvetica-Bold').fontSize(8.5).fillColor('#000000').text(label, rightX, metaRightY, { width: 85 });
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#000000').text(val, rightX + 85, metaRightY, { width: rightWidth - 85 });
                metaRightY += 14;
                if (subVal) {
                    pdfDoc.font('Helvetica').fontSize(7.5).fillColor('#333333').text(subVal, rightX + 85, metaRightY - 1, { width: rightWidth - 85 });
                    metaRightY += 12;
                }
            };

            renderMetaRow(docNumberLabel, docCode);
            renderMetaRow('Sales', salesRep);
            renderMetaRow('Branch', branch);
            renderMetaRow('Date', docDateStr, docTimeStr);

            pdfDoc.y = Math.max(curY + 10, metaRightY + 8, 195);

            // ── 3. Line Items Table ──────────────────────────────────────────
            const items = Array.isArray(doc.items) ? doc.items : [];
            let calcSubtotal = 0;
            let calcTotalDisc = 0;

            const tableRows = items.map((item, idx) => {
                const qty = Number(item.quantity || item.qty || 1);
                const rate = Number(item.unitPrice || item.rate || 0);
                const gross = qty * rate;
                const isTradeIn = rate < 0 || gross < 0;
                const disc = isTradeIn ? 0 : Number(item.discount || item.discountAmount || 0);
                const lineTotal = item.subtotal !== undefined ? Number(item.subtotal) : (gross - disc);
                calcSubtotal += gross;
                calcTotalDisc += disc;

                let name = item.productName || item.product?.name || item.productId?.name || item.description || `Item #${idx + 1}`;
                if (isTradeIn && !name.toLowerCase().includes('trade-in') && !name.toLowerCase().includes('exchange')) {
                    name += ' (Trade-in / Exchange)';
                }
                const desc = item.description && item.description !== name ? `\n${item.description}` : '';

                return {
                    description: `${name}${desc}`,
                    rate: fmtNum(rate),
                    qty: String(qty),
                    amount: fmtNum(lineTotal)
                };
            });

            if (tableRows.length === 0) {
                tableRows.push({
                    description: doc.jobCaption || 'General Engineering / Repair Service',
                    rate: fmtNum(doc.grandTotal || doc.totalAmount || 0),
                    qty: '1',
                    amount: fmtNum(doc.grandTotal || doc.totalAmount || 0)
                });
            }

            const table = {
                headers: [
                    { label: 'DESCRIPTION', property: 'description', width: 263, align: 'left', headerColor: '#FFFFFF', headerAlign: 'left' },
                    { label: 'RATE', property: 'rate', width: 85, align: 'right', headerColor: '#FFFFFF', headerAlign: 'right' },
                    { label: 'QTY', property: 'qty', width: 55, align: 'center', headerColor: '#FFFFFF', headerAlign: 'center' },
                    { label: 'AMOUNT', property: 'amount', width: 120, align: 'right', headerColor: '#FFFFFF', headerAlign: 'right' },
                ],
                datas: tableRows,
                options: {
                    padding: 5,
                    columnSpacing: 4,
                    divider: {
                        header: { disabled: false, width: 1.2, opacity: 1 },
                        horizontal: { disabled: false, width: 0.5, opacity: 0.15 }
                    }
                }
            };

            const renderDocSummaryAndFooter = () => {
                pdfDoc.moveDown(0.5);
                // If not enough vertical space remains on the current page for summary, terms, and signatures, advance to next page
                const neededHeight = 220;
                if (pdfDoc.y + neededHeight > pdfDoc.page.height - 40) {
                    pdfDoc.addPage();
                    drawOfficialHeader(pdfDoc, settings);
                    pdfDoc.y = 115;
                }
                const summaryY = Math.max(pdfDoc.y + 10, pdfDoc.y < 150 ? 115 : 420);
                const summaryWidth = 220;
                const summaryX = pdfDoc.page.width - 36 - summaryWidth;

                const grandTotal = Number(doc.grandTotal !== undefined ? doc.grandTotal : (doc.totalAmount || calcSubtotal - calcTotalDisc));
                const advance = Number(doc.advanceAmount || doc.amountPaid || 0);
                const balance = Number(doc.balanceAmount !== undefined ? doc.balanceAmount : Math.max(0, grandTotal - advance));
                const totalDisc = calcTotalDisc || Number(doc.totalDiscount || 0);

                // Left: Remarks, Terms & Conditions
                const leftWidth = summaryX - 36 - 20;
                pdfDoc.font('Helvetica-Bold').fontSize(8.5).fillColor('#000000').text('Remarks        :', 36, summaryY);
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#111111').text(doc.remarks || doc.jobCaption || 'Thank you for your business.', 105, summaryY, { width: leftWidth - 70 });

                const termsY = pdfDoc.y + 10;
                pdfDoc.font('Helvetica-Bold').fontSize(8.5).fillColor('#000000').text('TERMS & CONDITIONS:', 36, termsY);
                pdfDoc.font('Helvetica').fontSize(7.5).fillColor('#444444');
                const defaultTerms = isInvoice
                    ? '1. Cheques payable to "GLX TRUCK BODY ENGINEERS".\n2. Goods received in good condition.\n3. Warranty covers manufacturing defects only.'
                    : '1. 50% Advance with order confirmation.\n2. Balance on completion before delivery.\n3. Quotation valid for 30 days from date of issue.';
                pdfDoc.text(doc.conditionOfPayments || defaultTerms, 36, termsY + 12, { width: leftWidth });

                // Right: Totals in a small light grey box like the payment receipt (no bold, amounts right-aligned)
                let rY = summaryY;
                const showAdv = advance > 0 && !isInvoice; // Invoices never print ADVANCE PAID / BALANCE DUE
                const tbx = summaryX - 6, tbw = summaryWidth + 12;
                const totalsBoxH = 3 + 2 + 14 + 14 + 5 + 13 + 4 + (showAdv ? 14 * 2 - 2 : 0) + 2;
                pdfDoc.save();
                pdfDoc.lineWidth(0.8).roundedRect(tbx, rY - 5, tbw, totalsBoxH + 1, 4).fillAndStroke('#F8FAFC', '#E9EEF4');
                pdfDoc.restore();
                rY += 2;
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#1E293B').text('SUB TOTAL', summaryX, rY, { lineBreak: false });
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#1E293B').text(fmtNum(calcSubtotal || grandTotal), summaryX, rY, { width: summaryWidth, align: 'right' });

                // DISCOUNT is always shown: red with a minus when there is one, 0.00 otherwise
                {
                    rY += 14;
                    const discColor = totalDisc > 0 ? '#B91C1C' : '#1E293B';
                    pdfDoc.font('Helvetica').fontSize(8.5).fillColor(discColor).text('DISCOUNT', summaryX, rY, { lineBreak: false });
                    pdfDoc.font('Helvetica').fontSize(8.5).fillColor(discColor).text(totalDisc > 0 ? `-${fmtNum(totalDisc)}` : fmtNum(0), summaryX, rY, { width: summaryWidth, align: 'right' });
                }

                rY += 14;
                pdfDoc.moveTo(summaryX, rY).lineTo(summaryX + summaryWidth, rY).lineWidth(0.6).strokeColor('#CBD5E1').stroke();
                rY += 5;

                pdfDoc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text('GRAND TOTAL', summaryX, rY, { lineBreak: false });
                pdfDoc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text(fmtNum(grandTotal), summaryX, rY, { width: summaryWidth, align: 'right' });
                // GRAND TOTAL: no underline (Dilum removed the double line on 17 Dec)

                if (showAdv) {
                    rY += 13 + 4;
                    pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#047857').text('ADVANCE PAID', summaryX, rY, { lineBreak: false });
                    pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#047857').text(`-${fmtNum(advance)}`, summaryX, rY, { width: summaryWidth, align: 'right' });

                    rY += 14;
                    pdfDoc.font('Helvetica').fontSize(8.5).fillColor(balance > 0 ? '#B91C1C' : '#047857').text('BALANCE DUE', summaryX, rY, { lineBreak: false });
                    pdfDoc.font('Helvetica').fontSize(8.5).fillColor(balance > 0 ? '#B91C1C' : '#047857').text(fmtNum(balance), summaryX, rY, { width: summaryWidth, align: 'right' });
                }

                // Bottom: Signatures and red print timestamp
                const bottomY = Math.max(pdfDoc.y + 40, pdfDoc.page.height - 110);
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#000000').text('Yours Faithfully,', 36, bottomY);
                pdfDoc.font('Helvetica-Bold').fontSize(8.5).fillColor('#000000').text(`GLX INDUSTRIES - ${branch}`, 36, bottomY + 12);

                pdfDoc.fillColor('#444444').font('Helvetica').fontSize(10).text('............................................................', 36, bottomY + 40);
                pdfDoc.fillColor('#000000').font('Helvetica-Bold').fontSize(8).text(`Authorized Signature (${salesRep})`, 36, bottomY + 52);

                pdfDoc.fillColor('#DC2626').font('Helvetica-Bold').fontSize(8).text(`Printed at    ${printTimestamp}`, 36, bottomY + 68);

                // Multi-page bottom disclaimer
                const range = pdfDoc.bufferedPageRange();
                for (let i = range.start; i < range.start + range.count; i++) {
                    pdfDoc.switchToPage(i);
                    pdfDoc.page.margins.bottom = 0;
                    const footerY = pdfDoc.page.height - 22;
                    pdfDoc.moveTo(36, footerY - 4).lineTo(pdfDoc.page.width - 36, footerY - 4).lineWidth(0.5).strokeColor('#E2E8F0').stroke();
                    pdfDoc.fillColor('#64748B').font('Helvetica').fontSize(7)
                        .text('GLX TRUCK BODY ENGINEERS - Computer Generated Official Document', 36, footerY, { lineBreak: false });
                    const pageText = `Page ${i + 1} of ${range.count}`;
                    const pageTextWidth = pdfDoc.widthOfString(pageText);
                    pdfDoc.text(pageText, pdfDoc.page.width - 36 - pageTextWidth, footerY, { lineBreak: false });
                }

                pdfDoc.end();
            };

            try {
                const tableResult = pdfDoc.table(table, {
                    prepareHeader: () => pdfDoc.font('Helvetica-Bold').fontSize(8.5).fillColor('#334155'),
                    prepareRow: () => pdfDoc.font('Helvetica').fontSize(8).fillColor('#1E293B')
                });

                if (tableResult instanceof Promise) {
                    tableResult.then(renderDocSummaryAndFooter).catch(reject);
                } else {
                    renderDocSummaryAndFooter();
                }
            } catch (tableErr) {
                renderDocSummaryAndFooter();
            }

        } catch (err) {
            reject(err);
        }
    });
};

/**
 * Generate a professional, clean A4 PDF buffer for any Payment Receipt or Voucher.
 * 100% Matches GLX Physical Print Letterhead.
 */
export const generatePaymentReceiptPDF = async ({ payment, settings = null }) => {
    // Enrich allocations with linked invoice/quotation totals & remaining balance due if missing
    if (payment) {
        try {
            await enrichPaymentWithDocumentDetails(payment);
        } catch (e) {
            // continue if enrichment fails
        }
    }

    return new Promise((resolve, reject) => {
        try {
            const pdfDoc = new PdfPrinter({
                margin: 36,
                size: 'A4',
                layout: 'portrait',
                info: {
                    Title: `RECEIPT - ${payment.paymentNumber || 'REC'}`,
                    Author: 'GLX TRUCK BODY ENGINEERS',
                    Subject: 'Official Payment Receipt',
                }
            });

            const buffers = [];
            pdfDoc.on('data', buffers.push.bind(buffers));
            pdfDoc.on('end', () => resolve(Buffer.concat(buffers)));
            pdfDoc.on('error', reject);

            const isVoucher = payment.direction === 'paid' || !!payment.voucherType;
            const docTitle = isVoucher ? 'PAYMENT VOUCHER' : 'PAYMENT RECEIPT';
            const isCancelled = payment.status === 'cancelled';
            const docCode = payment.paymentNumber || (isVoucher ? 'VOU-001' : 'REC-001');

            const partyName = payment.partyName || 
                payment.customerId?.displayName || payment.customerId?.companyName || 
                payment.supplierId?.displayName || payment.supplierId?.companyName || 
                payment.employeeId?.callingName || `${payment.employeeId?.firstName || ''} ${payment.employeeId?.lastName || ''}`.trim() || 
                'Valued Customer';

            const partyPhone = payment.customerPhone || 
                payment.customerId?.primaryContact?.phone || payment.customerId?.primaryContact?.mobile || 
                payment.supplierId?.primaryContact?.phone || payment.supplierId?.primaryContact?.mobile || '—';

            const partyAddress = payment.customerId?.billingAddress?.line1 || payment.customerId?.billingAddress?.city || 
                payment.supplierId?.address?.line1 || '—';

            const vehicleNo = payment.vehicleNo || payment.vehicleNumber || '';
            const rawDate = payment.paymentDate || payment.createdAt || new Date();
            const docDateStr = fmtDate(rawDate);
            const docTimeStr = fmtTime(rawDate);
            const printTimestamp = fmtPrintTs();

            const allocations = payment.allocations || [];
            const totalPaid = Number(payment.amount || 0);
            const totalAlloc = allocations.reduce((s, a) => s + (Number(a.amount) || 0), 0);
            const unalloc = Number(payment.unallocatedAmount !== undefined ? payment.unallocatedAmount : Math.max(0, totalPaid - totalAlloc));

            // Compute Full Total, Paid Amount, and Balance Due
            let fullTotal = Number(payment.totalDocAmount || 0);
            let balanceDue = payment.totalBalanceDue !== undefined 
                ? Number(payment.totalBalanceDue) 
                : (allocations.length > 0 && allocations[0].balanceDue !== undefined ? Number(allocations[0].balanceDue) : -1);

            if (allocations.length > 0) {
                let sumDoc = 0;
                let sumBal = 0;
                let hasBal = false;
                allocations.forEach(a => {
                    if (a.docTotal !== undefined) sumDoc += Number(a.docTotal || 0);
                    if (a.balanceDue !== undefined) {
                        sumBal += Number(a.balanceDue || 0);
                        hasBal = true;
                    }
                });
                if (sumDoc > 0 && fullTotal <= 0) fullTotal = sumDoc;
                if (hasBal && balanceDue < 0) balanceDue = sumBal;
            }

            if (fullTotal <= 0) {
                if (balanceDue >= 0) {
                    fullTotal = totalPaid + balanceDue;
                } else {
                    fullTotal = totalPaid;
                }
            }

            if (balanceDue < 0) {
                balanceDue = Math.max(0, fullTotal - totalPaid);
            }

            // Breakdown: Full Amount = Total Paid (earlier + this payment) + Balance Due
            const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
            const thisPaymentApplied = r2(allocations.length > 0 && totalAlloc > 0 ? totalAlloc : totalPaid);
            let totalPaidToDate = r2(fullTotal - balanceDue);
            if (totalPaidToDate < thisPaymentApplied) totalPaidToDate = thisPaymentApplied;
            if (totalPaidToDate > fullTotal) totalPaidToDate = r2(fullTotal);
            balanceDue = r2(Math.max(0, fullTotal - totalPaidToDate));
            const paidEarlier = r2(Math.max(0, totalPaidToDate - thisPaymentApplied));

            let methodLabel = (payment.method || 'cash').toUpperCase().replace('_', ' ');
            let methodDetails = '';
            if (payment.method === 'cheque') {
                const chqDate = payment.chequeDate ? ` dated ${fmtDate(payment.chequeDate)}` : '';
                methodDetails = `Cheque #${payment.chequeNumber || 'N/A'}${chqDate}${payment.bankName ? ` (${payment.bankName})` : ''}`;
            } else if (payment.method === 'bank_transfer') {
                methodDetails = `Txn Ref: ${payment.transactionReference || 'N/A'}${payment.bankName ? ` (${payment.bankName})` : ''}`;
            }

            const handledBy = (payment.receivedBy?.firstName ? `${payment.receivedBy.firstName} ${payment.receivedBy.lastName || ''}`.trim() : null) || 
                (payment.createdBy?.firstName ? `${payment.createdBy.firstName} ${payment.createdBy.lastName || ''}`.trim() : null) || 
                payment.receivedBy?.name || 
                payment.createdBy?.name || 
                'Cashier Desk';

            const branchVal = payment.branch || 'JA-ELA';

            // ── 1. Official Header ───────────────────────────────────────────
            drawOfficialHeader(pdfDoc, settings, true);

            // Document Title Header Banner matching online view exactly
            // divider is at 104; 12pt gap -> title box starts at 116
            const titleY = 116;
            const titleBoxH = 22;
            pdfDoc.roundedRect(36, titleY, pdfDoc.page.width - 72, titleBoxH, 4).fillAndStroke('#F8FAFC', '#CBD5E1');
            // Center text vertically: titleY + 7 (perfect 50/50 optical centering for uppercase in 22pt box)
            pdfDoc.font('Helvetica-Bold').fontSize(11).fillColor(isCancelled ? '#DC2626' : '#0F172A')
                .text(isCancelled ? `${docTitle} - CANCELLED` : docTitle, 36, titleY + 7, { align: 'center', width: pdfDoc.page.width - 72, characterSpacing: 1.5, lineBreak: false });

            // ── 2. Meta Info (Customer Left vs Document Details Right) ────────
            // title box ends at 138; meta starts at 152 (14pt clean margin below banner)
            const metaY = 152;

            // Left Column: Customer / Beneficiary
            pdfDoc.font('Helvetica').fontSize(8).fillColor('#64748B')
                .text(isVoucher ? 'PAID TO / BENEFICIARY' : 'BILL TO / CUSTOMER', 36, metaY);
            pdfDoc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A')
                .text(partyName, 36, metaY + 13, { width: 280 });

            let curY = pdfDoc.y + 2;
            if (partyAddress && partyAddress !== '—') {
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(partyAddress, 36, curY, { width: 280 });
                curY = pdfDoc.y + 2;
            }
            if (partyPhone && partyPhone !== '—') {
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(partyPhone, 36, curY);
                curY = pdfDoc.y + 2;
            }
            if (vehicleNo) {
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(`Vehicle No: ${vehicleNo}`, 36, curY);
                curY = pdfDoc.y + 2;
            }

            // Right Column: Receipt No, Sales, Branch, Date, Method
            const rightX = 350;
            const rightWidth = pdfDoc.page.width - 36 - rightX;
            let metaRightY = metaY;

            const renderMetaRow = (label, val, subVal = '') => {
                pdfDoc.font('Helvetica').fontSize(8).fillColor('#64748B').text(label, rightX, metaRightY, { width: 85 });
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#1E293B').text(val, rightX + 85, metaRightY, { width: rightWidth - 85 });
                metaRightY += 14;
                if (subVal) {
                    pdfDoc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(subVal, rightX + 85, metaRightY - 1, { width: rightWidth - 85 });
                    metaRightY += 12;
                }
            };

            renderMetaRow(isVoucher ? 'Voucher No.' : 'Receipt No.', docCode);
            renderMetaRow('Sales', handledBy);
            renderMetaRow('Branch', branchVal);
            renderMetaRow('Date', docDateStr, docTimeStr);

            // Method line
            pdfDoc.font('Helvetica-Bold').fontSize(8).fillColor('#0F172A')
                .text(`Method: ${methodLabel} (${isCancelled ? 'CANCELLED' : 'CONFIRMED'})`, rightX, metaRightY + 2);
            metaRightY += 14;

            // CRITICAL: Reset X cursor to left margin before table rendering.
            // After rendering the right meta column (at rightX=350), pdfDoc.x is stuck at 350.
            // pdfkit-table uses pdfDoc.x as the starting X, so without reset, table starts at x=350
            // causing columns to overflow the right edge of the A4 page (595pt).
            pdfDoc.x = pdfDoc.page.margins.left || 36;
            pdfDoc.y = Math.max(curY + 12, metaRightY + 10, 225);

            // ── 3. Table of Allocations (Exact Columns: DESCRIPTION, RATE, QTY, AMOUNT) ──
            const tableRows = [];
            if (allocations.length > 0) {
                allocations.forEach(alloc => {
                    const docTypeStr = (alloc.documentType || 'Invoice').toUpperCase();
                    const docNum = alloc.documentNumber || `ID: ${String(alloc.documentId).slice(-6)}`;
                    const amt = Number(alloc.amount || 0);

                    let details = `Payment Method: ${methodLabel}${methodDetails ? ` (${methodDetails})` : ''}`;
                    if (alloc.docTotal) details += ` · Doc Total: ${fmtNum(alloc.docTotal)}`;
                    if (alloc.balanceDue !== undefined && alloc.balanceDue >= 0) details += ` · Remaining Due: ${fmtNum(alloc.balanceDue)}`;

                    tableRows.push({
                        description: `Payment Received — Settlement for ${docTypeStr} ${docNum}\n${details}`,
                        rate: fmtNum(amt),
                        qty: '1',
                        amount: fmtNum(amt)
                    });
                });
            } else {
                tableRows.push({
                    description: `${isVoucher ? 'Expense / Voucher Payment' : 'Customer Advance Payment Deposit / Credit on Account'}\nPayment Method: ${methodLabel}${methodDetails ? ` (${methodDetails})` : ''}${payment.notes ? ` · ${payment.notes}` : ''}`,
                    rate: fmtNum(totalPaid),
                    qty: '1',
                    amount: fmtNum(totalPaid)
                });
            }

            if (allocations.length > 0 && unalloc > 0) {
                tableRows.push({
                    description: `Unallocated Payment Balance / Available Account Credit\nRetained on customer account for future invoices`,
                    rate: fmtNum(unalloc),
                    qty: '1',
                    amount: fmtNum(unalloc)
                });
            }

            const table = {
                headers: [
                    { label: 'DESCRIPTION', property: 'description', width: 263, align: 'left', headerColor: '#FFFFFF', headerAlign: 'left' },
                    { label: 'RATE', property: 'rate', width: 85, align: 'right', headerColor: '#FFFFFF', headerAlign: 'right' },
                    { label: 'QTY', property: 'qty', width: 55, align: 'center', headerColor: '#FFFFFF', headerAlign: 'center' },
                    { label: 'AMOUNT', property: 'amount', width: 120, align: 'right', headerColor: '#FFFFFF', headerAlign: 'right' },
                ],
                datas: tableRows,
                options: {
                    padding: 5,
                    columnSpacing: 4,
                    divider: {
                        header: { disabled: false, width: 0.8, opacity: 0.8 },
                        horizontal: { disabled: false, width: 0.5, opacity: 0.15 }
                    }
                }
            };

            const renderReceiptSummaryAndFooter = async () => {
                pdfDoc.moveDown(0.5);
                const summaryY = pdfDoc.y + 12;
                const summaryWidth = 220;
                const summaryX = pdfDoc.page.width - 42 - summaryWidth;

                // Left: Remarks & Amount in Words
                const leftWidth = summaryX - 36 - 20;
                pdfDoc.font('Helvetica').fontSize(8).fillColor('#64748B').text('Remarks:', 36, summaryY);
                pdfDoc.font('Helvetica').fontSize(8.5).fillColor('#1E293B').text(
                    payment.notes || (allocations.length > 0 ? `Settlement for ${allocations.map(a => a.documentNumber).filter(Boolean).join(', ')}` : 'Payment received with thanks'),
                    80, summaryY, { width: leftWidth - 45 }
                );

                const wordsY = pdfDoc.y + 8;
                pdfDoc.font('Helvetica').fontSize(8).fillColor('#64748B').text('Amount in Words:', 36, wordsY);
                pdfDoc.font('Helvetica').fontSize(8).fillColor('#0F172A').text(convertNumberToWords(totalPaid), 36, wordsY + 12, { width: leftWidth });

                if (payment.bankAccountId) {
                    const bName = payment.bankAccountId.bankName || 'GLX Account';
                    const bAcc = payment.bankAccountId.accountNumber || '';
                    pdfDoc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(`Deposited To: ${bName} (${bAcc})`, 36, pdfDoc.y + 6, { width: leftWidth });
                }

                // Right: Payment breakdown (Full Amount, This Payment, Total Paid box, Balance Due)
                let rY = summaryY;
                const bx = summaryX - 6, bw = summaryWidth + 12;

                // Full Amount / Total Paid / Balance Due in a small light grey box (no bold)
                const greyRows = [['FULL AMOUNT', fullTotal, '#1E293B'], ['TOTAL PAID AMOUNT', totalPaidToDate, '#047857'], ['REMAINING BALANCE DUE', balanceDue, '#B91C1C']];
                const showUnalloc = unalloc > 0 && allocations.length > 0;
                const greyH = 3 + 2 + 14 * 2 + 5 + 9 + 5 + (showUnalloc ? 14 : 0);
                pdfDoc.save();
                pdfDoc.lineWidth(0.8).roundedRect(bx, rY - 3, bw, greyH, 4).fillAndStroke('#F8FAFC', '#E9EEF4');
                pdfDoc.restore();
                rY += 2;
                greyRows.forEach(([label, val, color], i) => {
                    if (i === 2) {
                        rY += 1;
                        pdfDoc.moveTo(summaryX, rY - 2).lineTo(summaryX + summaryWidth, rY - 2).lineWidth(0.6).strokeColor('#CBD5E1').stroke();
                        rY += 4;
                    }
                    pdfDoc.font('Helvetica').fontSize(8.5).fillColor(color).text(label, summaryX, rY, { lineBreak: false });
                    pdfDoc.font('Helvetica').fontSize(8.5).fillColor(color).text(fmtNum(val), summaryX, rY, { width: summaryWidth, align: 'right' });
                    rY += 14;
                });
                if (showUnalloc) {
                    pdfDoc.font('Helvetica').fontSize(8).fillColor('#475569').text('UNALLOCATED CREDIT', summaryX, rY, { lineBreak: false });
                    pdfDoc.font('Helvetica').fontSize(8).fillColor('#475569').text(fmtNum(unalloc), summaryX, rY, { width: summaryWidth, align: 'right' });
                    rY += 14;
                }
                rY = summaryY - 3 + greyH + 18;
                // THIS PAYMENT in a blue box with its payment method and earlier payments
                const boxH = 6 + 16 + 12 + (methodDetails ? 12 : 0) + 4 + 8 + 6;
                pdfDoc.save();
                pdfDoc.lineWidth(0.8).roundedRect(bx, rY - 3, bw, boxH, 4).fillAndStroke('#DBEAFE', '#60A5FA');
                pdfDoc.restore();
                let by = rY + 3;
                pdfDoc.font('Helvetica-Bold').fontSize(9.75).fillColor('#1E3A8A').text('THIS PAYMENT', summaryX, by);
                pdfDoc.font('Helvetica-Bold').fontSize(10.75).fillColor('#1D4ED8').text(fmtNum(thisPaymentApplied), summaryX, by - 0.5, { width: summaryWidth, align: 'right' });
                by += 16;
                pdfDoc.font('Helvetica').fontSize(7.5).fillColor('#1E40AF').text('Payment Method', summaryX, by);
                pdfDoc.font('Helvetica-Bold').fontSize(7.5);
                const mW = pdfDoc.widthOfString(methodLabel) + 12;
                pdfDoc.save();
                pdfDoc.roundedRect(summaryX + summaryWidth - mW, by - 2.6, mW, 11, 5.5).fill('#2563EB');
                pdfDoc.restore();
                pdfDoc.font('Helvetica-Bold').fontSize(7.5).fillColor('#FFFFFF').text(methodLabel, summaryX + summaryWidth - mW, by, { width: mW, align: 'center' });
                by += 12;
                if (methodDetails) {
                    pdfDoc.font('Helvetica').fontSize(7).fillColor('#1E40AF').text(methodDetails, summaryX, by, { width: summaryWidth, align: 'right' });
                    by += 12;
                }
                pdfDoc.save();
                pdfDoc.moveTo(summaryX, by).lineTo(summaryX + summaryWidth, by).lineWidth(0.5).dash(1.5, { space: 1.5 }).strokeColor('#93C5FD').stroke();
                pdfDoc.undash();
                pdfDoc.restore();
                by += 4;
                pdfDoc.font('Helvetica').fontSize(7).fillColor('#3B5B9A').text('Earlier Payments', summaryX, by);
                pdfDoc.font('Helvetica').fontSize(7).fillColor('#3B5B9A').text(fmtNum(paidEarlier), summaryX, by, { width: summaryWidth, align: 'right' });
                rY = rY - 3 + boxH;

                // Bottom: Signatures, red print timestamp, and QR Code
                const bottomY = Math.max(pdfDoc.y + 14, rY + 14);
                pdfDoc.font('Helvetica').fontSize(8).fillColor('#334155').text('Yours Faithfully,', 36, bottomY);
                pdfDoc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text(`GLX INDUSTRIES - ${branchVal}`, 36, bottomY + 12);

                // Embed official seal image if available - placed safely below company name, centered on dotted line
                const sealData = settings?.companySeal;
                if (sealData && sealData.includes('base64,')) {
                    try {
                        const sealBuffer = Buffer.from(sealData.split('base64,')[1], 'base64');
                        pdfDoc.image(sealBuffer, 135, bottomY + 30, { width: 44, height: 44 });
                    } catch (e) {}
                }

                // Embed signature image if available - placed directly above dotted line, safely below company name
                const sigData = payment.receivedBy?.signature || payment.createdBy?.signature || settings?.bossSignature;
                if (sigData && sigData.includes('base64,')) {
                    try {
                        const sigBuffer = Buffer.from(sigData.split('base64,')[1], 'base64');
                        pdfDoc.image(sigBuffer, 36, bottomY + 28, { width: 95, height: 32 });
                    } catch (e) {}
                }

                pdfDoc.fillColor('#64748B').font('Helvetica').fontSize(10).text('............................................................', 36, bottomY + 62);
                const signerTitle = payment.receivedBy?.firstName ? handledBy : (settings?.bossName || handledBy);
                pdfDoc.fillColor('#334155').font('Helvetica').fontSize(7.5).text(`Authorized Signature (${signerTitle})`, 36, bottomY + 76);

                pdfDoc.fillColor('#64748B').font('Helvetica').fontSize(7.5).text(`Printed at    ${printTimestamp}`, 36, bottomY + 90);

                // QR Code on right side matching online view
                const qrString = payment.publicToken 
                    ? `https://glxgroup.lk/public/documents/${payment.publicToken}` 
                    : `https://glxgroup.lk/public/documents/${docCode}`;
                try {
                    const qrBuffer = await QRCode.toBuffer(qrString, { width: 140, margin: 0 });
                    const qrSize = 66, qrPad = 5;
                    const frameW = qrSize + qrPad * 2, frameH = qrSize + qrPad * 2 + 10;
                    const frameX = pdfDoc.page.width - 36 - frameW;
                    pdfDoc.save();
                    pdfDoc.lineWidth(0.6).roundedRect(frameX, bottomY, frameW, frameH, 4).stroke('#E2E8F0');
                    pdfDoc.restore();
                    pdfDoc.image(qrBuffer, frameX + qrPad, bottomY + qrPad, { width: qrSize, height: qrSize });
                    pdfDoc.font('Helvetica').fontSize(6.5).fillColor('#64748B').text('Scan to verify', frameX, bottomY + qrPad + qrSize + 2, { width: frameW, align: 'center', lineBreak: false });
                } catch (qrErr) {}

                // Draw outer card border around the receipt matching online view
                const cardMargin = 20;
                const cardTop = 14;
                const cardBottom = Math.max(bottomY + 104, 520);
                pdfDoc.roundedRect(cardMargin, cardTop, pdfDoc.page.width - (cardMargin * 2), cardBottom - cardTop, 8)
                    .lineWidth(1).strokeColor('#E2E8F0').stroke();

                if (isCancelled) {
                    // Big stamp across the page. lineBreak: false keeps it on this page.
                    const cx = pdfDoc.page.width / 2;
                    pdfDoc.save().rotate(-20, { origin: [cx, 360] }).fillOpacity(0.28).strokeOpacity(0.28);
                    pdfDoc.roundedRect(cx - 205, 318, 410, 84, 10).lineWidth(5).stroke('#DC2626');
                    pdfDoc.font('Helvetica-Bold').fontSize(56).fillColor('#DC2626', 0.28);
                    pdfDoc.text('CANCELLED', cx - pdfDoc.widthOfString('CANCELLED') / 2, 340, { lineBreak: false });
                    pdfDoc.restore();
                }
                pdfDoc.end();
            };

            try {
                const tableResult = pdfDoc.table(table, {
                    prepareHeader: () => pdfDoc.font('Helvetica-Bold').fontSize(8).fillColor('#475569'),
                    prepareRow: () => pdfDoc.font('Helvetica').fontSize(8).fillColor('#1E293B')
                });

                if (tableResult instanceof Promise) {
                    tableResult.then(renderReceiptSummaryAndFooter).catch(reject);
                } else {
                    renderReceiptSummaryAndFooter().catch(reject);
                }
            } catch (tableErr) {
                renderReceiptSummaryAndFooter().catch(reject);
            }

        } catch (err) {
            reject(err);
        }
    });
};
