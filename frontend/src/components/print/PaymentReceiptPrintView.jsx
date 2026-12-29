import React, { forwardRef, useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useAuthStore } from '../../store/authStore';
import { useSettings } from '../../features/settings/useSettings';
import { exportElementToPDF, printElementAsPDF, buildPaymentFileName } from '../../utils/dataExport';

export const DOCUMENT_FONT_FAMILY = "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', Arial, sans-serif";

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

const PaymentReceiptPrintView = forwardRef(({ payment, companyInfo, hideToolbar = false, hideLetterheadHeader = false, onPrint, onDownload }, ref) => {
    if (!payment) return null;

    const { user: currentUser } = useAuthStore();
    const [showLetterheadHeader, setShowLH] = useState(!hideLetterheadHeader);

    useEffect(() => {
        setShowLH(!hideLetterheadHeader);
    }, [hideLetterheadHeader]);

    const isVoucher = payment.direction === 'paid' || !!payment.voucherType;
    const docTitle = isVoucher ? 'PAYMENT VOUCHER' : 'PAYMENT RECEIPT';
    const isCancelled = payment.status === 'cancelled';
    const docCode = payment.paymentNumber || (isVoucher ? 'VOU-001' : 'REC-001');

    const handlePrintClick = () => {
        if (onPrint) {
            onPrint();
        } else if (ref && ref.current) {
            printElementAsPDF(ref.current);
        } else {
            window.print();
        }
    };

    const handleDownloadClick = async () => {
        if (onDownload) {
            onDownload();
        } else if (ref && ref.current) {
            const filename = buildPaymentFileName(payment, !showLetterheadHeader ? 'no_header' : '');
            await exportElementToPDF(ref.current, filename);
        }
    };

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

    const paymentDate = payment.paymentDate || payment.createdAt || new Date();
    const allocations = Array.isArray(payment.allocations) ? payment.allocations : [];
    const totalAmount = Number(payment.amount || 0);
    const totalAllocated = allocations.reduce((s, a) => s + (Number(a.amount) || 0), 0);
    const unallocated = Number(payment.unallocatedAmount !== undefined ? payment.unallocatedAmount : Math.max(0, totalAmount - totalAllocated));

    // Calculate Full Total, Paid Amount & remaining Balance Due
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
            fullTotal = totalAmount + balanceDue;
        } else {
            fullTotal = totalAmount;
        }
    }

    if (balanceDue < 0) {
        balanceDue = Math.max(0, fullTotal - totalAmount);
    }

    // Breakdown: Full Amount = Total Paid (earlier + this payment) + Balance Due.
    // "This payment" counted against the document(s) is the allocated part; any
    // unallocated part is shown separately as credit.
    const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
    const thisPaymentApplied = r2(allocations.length > 0 && totalAllocated > 0 ? totalAllocated : totalAmount);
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

    // Fallback: Fetch company settings internally if not passed or empty.
    // Only when logged in: /settings needs auth, and the public receipt page
    // (SMS link) already passes companyInfo.
    const hasCompanyInfo = !!(companyInfo && (companyInfo.companyName || companyInfo.bossSignature || companyInfo.companySeal));
    const isLoggedIn = useAuthStore((s) => s.isAuthenticated);
    const { data: internalSettingsData } = useSettings({ enabled: !hasCompanyInfo && !!isLoggedIn });
    const resolvedCompany = hasCompanyInfo
        ? companyInfo
        : (internalSettingsData?.data || companyInfo || {});

    // Resolve Active Signature and Seal
    const activeSignature = payment.receivedBy?.signature || 
        payment.createdBy?.signature || 
        currentUser?.signature || 
        resolvedCompany?.bossSignature || 
        '';

    const activeSeal = resolvedCompany?.companySeal || '';

    const handledBy = (payment.receivedBy?.firstName ? `${payment.receivedBy.firstName} ${payment.receivedBy.lastName || ''}`.trim() : null) || 
        (payment.createdBy?.firstName ? `${payment.createdBy.firstName} ${payment.createdBy.lastName || ''}`.trim() : null) || 
        currentUser?.fullName || 
        payment.receivedBy?.name || 
        payment.createdBy?.name || 
        resolvedCompany?.bossName ||
        'Cashier Desk';

    const signerName = (payment.receivedBy?.firstName ? `${payment.receivedBy.firstName} ${payment.receivedBy.lastName || ''}`.trim() : null) || 
        (payment.createdBy?.firstName ? `${payment.createdBy.firstName} ${payment.createdBy.lastName || ''}`.trim() : null) || 
        currentUser?.fullName || 
        payment.receivedBy?.name || 
        payment.createdBy?.name || 
        resolvedCompany?.bossName || 
        'Managing Director';

    const branchVal = payment.branch || 'JA-ELA';
    const printTimestamp = fmtPrintTs();

    const qrString = typeof window !== 'undefined' 
        ? (payment.publicToken ? `${window.location.origin}/public/documents/${payment.publicToken}` : window.location.href) 
        : `https://glxgroup.lk/public/documents/${payment.publicToken || docCode}`;

    const printStyles = `
        @page {
            size: A4 portrait;
            margin: 6mm 8mm;
        }
        @media screen {
            .receipt-print-page {
                background: #fff;
                box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.08), 0 2px 4px -1px rgba(0, 0, 0, 0.04);
                border: 1px solid #e2e8f0;
                margin-bottom: 24px;
                box-sizing: border-box;
                min-width: 740px !important;
            }
        }
        @media print {
            html, body {
                margin: 0 !important;
                padding: 0 !important;
                background: #fff !important;
                height: auto !important;
                overflow: visible !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
            }
            .no-print { display: none !important; }
            .receipt-print-wrapper {
                width: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
            }
            .receipt-print-page {
                width: 100% !important;
                max-width: 100% !important;
                height: auto !important;
                min-height: auto !important;
                max-height: 275mm !important;
                padding: 4mm 6mm !important;
                margin: 0 !important;
                box-sizing: border-box !important;
                box-shadow: none !important;
                border: none !important;
                overflow: hidden !important;
                page-break-after: avoid !important;
                page-break-before: avoid !important;
                page-break-inside: avoid !important;
                break-after: avoid !important;
                break-before: avoid !important;
                break-inside: avoid !important;
            }
            .receipt-print-page * {
                page-break-inside: avoid !important;
                break-inside: avoid !important;
            }
            .print-container table,
            .receipt-print-page table,
            table.print-table {
                background-color: transparent !important;
                background: transparent !important;
                table-layout: fixed !important;
                width: 100% !important;
            }
            .print-container table td,
            .receipt-print-page table td,
            table.print-table td {
                word-break: break-word !important;
                overflow-wrap: anywhere !important;
            }
        }
        .print-container table tbody tr,
        .receipt-print-page table tbody tr,
        table.print-table tbody tr {
            background-color: transparent !important;
            background: transparent !important;
        }
    `;

    return (
        <div style={{ fontFamily: DOCUMENT_FONT_FAMILY, color: '#111', background: '#fff', width: '100%', maxWidth: 'calc(210mm - 0.4in)', margin: '0 auto', fontSize: 12 }}>
            <style>{printStyles}</style>

            {/* ── Toolbar (no-print) ── */}
            {!hideToolbar && (
                <div className="no-print" style={{ marginBottom: 12, padding: '8px 12px', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 11.5 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 600, color: '#475569' }}>Document Type:</span>
                        <span style={{ fontWeight: 700, color: '#0f172a', textTransform: 'uppercase' }}>{docTitle}</span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <button 
                            type="button" 
                            onClick={() => setShowLH(p => !p)} 
                            style={{
                                padding: '5px 12px', borderRadius: 7, fontWeight: 600, fontSize: 11.5, cursor: 'pointer', border: '1px solid #cbd5e1',
                                background: !showLetterheadHeader ? '#b45309' : '#fff',
                                color: !showLetterheadHeader ? '#fff' : '#374151',
                            }}
                        >
                            {!showLetterheadHeader ? '✓ Without Header (Pre-printed)' : 'With Header (Letterhead)'}
                        </button>

                        <button
                            type="button"
                            onClick={handlePrintClick}
                            style={{
                                padding: '5px 14px', borderRadius: 7, fontWeight: 600, fontSize: 11.5, cursor: 'pointer', border: 'none',
                                background: '#059669', color: '#fff', display: 'inline-flex', alignItems: 'center', gap: 6,
                                boxShadow: '0 1px 2px rgba(0,0,0,0.1)'
                            }}
                            title="Print this receipt directly"
                        >
                            <span>🖨️</span>
                            <span>Print Receipt</span>
                        </button>

                        <button
                            type="button"
                            onClick={handleDownloadClick}
                            style={{
                                padding: '5px 14px', borderRadius: 7, fontWeight: 600, fontSize: 11.5, cursor: 'pointer', border: 'none',
                                background: '#2563eb', color: '#fff', display: 'inline-flex', alignItems: 'center', gap: 6,
                                boxShadow: '0 1px 2px rgba(0,0,0,0.1)'
                            }}
                            title="Download official PDF receipt"
                        >
                            <span>📥</span>
                            <span>Download PDF</span>
                        </button>
                    </div>
                </div>
            )}

            {/* ── Printable Page Root (Compact Single Page Layout) ── */}
            <div ref={ref} className="receipt-print-wrapper" style={{ width: '100%', maxWidth: '200mm', margin: '0 auto', fontFamily: DOCUMENT_FONT_FAMILY }}>
                <div 
                    className="receipt-print-page print-container single-page-doc" 
                    style={{ 
                        background: '#fff', 
                        padding: showLetterheadHeader ? '16px 20px 16px 20px' : '28mm 20px 16px 20px', 
                        width: '100%',
                        boxSizing: 'border-box',
                        margin: '0 auto',
                        fontFamily: DOCUMENT_FONT_FAMILY,
                        border: '1px solid #cbd5e1',
                        borderRadius: 8
                    }}
                >
                    {/* Cancelled: big stamp across the page, on screen, print and PDF */}
                    {isCancelled && (
                        <div aria-hidden="true" style={{ position: 'relative', height: 0, zIndex: 5, pointerEvents: 'none' }}>
                            {/* Placed from this 0-height box: the PDF export makes the page itself position: static */}
                            {/* and it copies the svg's own style into the picture, so the position is on a div around it */}
                            <div style={{ position: 'absolute', top: 194, left: '50%', marginLeft: -270, width: 540, height: 300 }}>
                                <svg width="540" height="300" viewBox="0 0 540 300" style={{ display: 'block' }}>
                                    <g transform="rotate(-20 270 150)" opacity="0.28">
                                        <rect x="25" y="100" width="490" height="100" rx="12" fill="none" stroke="#dc2626" strokeWidth="6" />
                                        <text x="270" y="173" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontSize="66" fontWeight="800" fill="#dc2626">CANCELLED</text>
                                    </g>
                                </svg>
                            </div>
                        </div>
                    )}

                    {/* ── 1. COMPANY HEADER ── */}
                    {showLetterheadHeader && (
                        <div style={{ borderBottom: '1.5px solid #444', paddingBottom: 10, marginBottom: 14 }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', borderSpacing: 0 }}>
                                <tbody>
                                    <tr>
                                        <td style={{ width: 79, verticalAlign: 'top', padding: 0 }}>
                                            {/* Logo top lines up with the top of "GLX TRUCK BODY ENGINEERS",
                                                bottom lines up with the bottom of the "Sri Lanka." address line */}
                                            <img 
                                                src="/logo.jpg" 
                                                alt="GLX Logo" 
                                                style={{ width: 78.75, height: 78.75, display: 'block', objectFit: 'contain', marginTop: 4.75 }} 
                                            />
                                        </td>
                                        <td style={{ verticalAlign: 'top', paddingLeft: 14 }}>
                                            <div style={{ fontWeight: 700, fontSize: 16.5, letterSpacing: 0.4, lineHeight: 1.15, color: '#0f172a' }}>
                                                GLX TRUCK BODY ENGINEERS
                                            </div>
                                            <div style={{ fontSize: 9.5, fontWeight: 500, letterSpacing: 0.6, lineHeight: 1.3, color: '#475569', marginBottom: 5 }}>
                                                ALUMINIUM, STEEL &amp; FREEZER BOX MANUFACTURE
                                            </div>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, fontSize: 11, lineHeight: 1.55, color: '#334155' }}>
                                                <div>
                                                    No.14, Negambo Road,<br />
                                                    Thudella, Ja-Ela,<br />
                                                    Sri Lanka.<br />
                                                    (11350)
                                                </div>
                                                <div>
                                                    No.2020/3L, 2, Seeduwa Road,<br />
                                                    Kotugoda, Ja-Ela.<br />
                                                    Sri Lanka.<br />
                                                    (11390)
                                                </div>
                                                <div style={{ fontSize: 11, lineHeight: 1.55 }}>
                                                    <div><span style={{ display: 'inline-block', width: 48, fontWeight: 500, color: '#475569' }}>Mobile</span> : 071 6666 888</div>
                                                    <div><span style={{ display: 'inline-block', width: 48, fontWeight: 500, color: '#475569' }}>Tel</span> : 011 740 4446</div>
                                                    <div><span style={{ display: 'inline-block', width: 48, fontWeight: 500, color: '#475569' }}>Email</span> : glx.engi@gmail.com</div>
                                                    <div><span style={{ display: 'inline-block', width: 48, fontWeight: 500, color: '#475569' }}>Web</span> : {companyInfo?.companyWebsite || 'www.glxgroup.lk'}</div>
                                                </div>
                                            </div>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    )}

                    {/* ── DOCUMENT TITLE HEADER ── */}
                    <div style={{ 
                        margin: '10px 0 14px 0', 
                        height: 30, 
                        background: '#f8fafc', 
                        border: '1px solid #cbd5e1', 
                        borderRadius: 4,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxSizing: 'border-box'
                    }}>
                        <span style={{ 
                            fontSize: 12.5, 
                            fontWeight: 700, 
                            letterSpacing: '2px', 
                            color: isCancelled ? '#dc2626' : '#0f172a', 
                            textTransform: 'uppercase',
                            lineHeight: 1,
                            fontFamily: DOCUMENT_FONT_FAMILY,
                            display: 'inline-block',
                            paddingTop: 1
                        }}>
                            {docTitle}{isCancelled ? ' - CANCELLED' : ''}
                        </span>
                    </div>

                    {/* ── 2. CUSTOMER + DOCUMENT META ── */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14, fontSize: 12.5 }}>
                        {/* Left: Customer / Party Block */}
                        <div style={{ maxWidth: '54%', lineHeight: 1.55 }}>
                            <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 3, textTransform: 'uppercase', letterSpacing: 0.4, color: '#475569' }}>
                                {isVoucher ? 'PAID TO / BENEFICIARY' : 'BILL TO / CUSTOMER'}
                            </div>
                            <div style={{ fontWeight: 700, fontSize: 13.5, color: '#0f172a' }}>{partyName}</div>
                            {partyAddress && partyAddress !== '—' && (
                                <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.45 }}>{partyAddress}</div>
                            )}
                            {partyPhone && partyPhone !== '—' && (
                                <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.45 }}>{partyPhone}</div>
                            )}
                            {vehicleNo && (
                                <div style={{ fontWeight: 600, fontFamily: DOCUMENT_FONT_FAMILY, fontSize: 12.5, marginTop: 4, color: '#0f172a', letterSpacing: 0.3 }}>
                                    Vehicle No: <span style={{ fontWeight: 700, color: '#0f172a' }}>{vehicleNo}</span>
                                </div>
                            )}
                        </div>

                        {/* Right: Meta Details (Invoice/Receipt No, Sales, Branch, Date) */}
                        <div style={{ textAlign: 'left', minWidth: 230 }}>
                            {[
                                [isVoucher ? 'Voucher No.' : 'Receipt No.', docCode],
                                ['Sales', handledBy],
                                ['Branch', branchVal],
                                ['Date', <>
                                    <span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums' }}>{fmtDate(paymentDate)}</span>
                                    {fmtTime(paymentDate) && <><br/><span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 11.5 }}>{fmtTime(paymentDate)}</span></>}
                                </>],
                            ].map(([label, value]) => (
                                <div key={label} style={{ display: 'grid', gridTemplateColumns: '110px 1fr', columnGap: 4, lineHeight: 1.6, fontSize: 12.5 }}>
                                    <span style={{ fontWeight: 600, color: '#475569' }}>{label}</span>
                                    <span style={{ color: '#0f172a', fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>&nbsp;&nbsp;{value}</span>
                                </div>
                            ))}

                            <div style={{ marginTop: 4, paddingTop: 3, borderTop: '1px dashed #cbd5e1' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', columnGap: 4, lineHeight: 1.6, fontSize: 12 }}>
                                    <span style={{ fontWeight: 600, color: '#475569' }}>Method</span>
                                    <span style={{ color: '#0f172a', fontWeight: 600 }}>&nbsp;&nbsp;{methodLabel} ({isCancelled ? 'CANCELLED' : 'CONFIRMED'})</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* ── 3. ITEMS TABLE ── */}
                    <table className="no-zebra print-table" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 12, marginBottom: 4, background: 'transparent' }}>
                        <colgroup>
                            <col style={{ width: 'auto' }} />
                            <col style={{ width: 95 }} />
                            <col style={{ width: 55 }} />
                            <col style={{ width: 105 }} />
                        </colgroup>
                        <thead>
                            <tr style={{ background: 'transparent', borderBottom: '1px solid #cbd5e1' }}>
                                <th style={{ padding: '6px 4px 6px 0', textAlign: 'left', fontWeight: 500, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: 0.4, color: '#475569', background: 'transparent' }}>
                                    DESCRIPTION
                                </th>
                                <th style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 500, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: 0.4, width: 95, color: '#475569', background: 'transparent', whiteSpace: 'nowrap' }}>
                                    RATE
                                </th>
                                <th style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 500, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: 0.4, width: 55, color: '#475569', background: 'transparent', whiteSpace: 'nowrap' }}>
                                    QTY
                                </th>
                                <th style={{ padding: '6px 0 6px 8px', textAlign: 'right', fontWeight: 500, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: 0.4, width: 105, color: '#475569', background: 'transparent', whiteSpace: 'nowrap' }}>
                                    AMOUNT
                                </th>
                            </tr>
                        </thead>
                        <tbody style={{ background: 'transparent' }}>
                            {allocations.length > 0 ? (
                                allocations.map((alloc, idx) => {
                                    const docTypeStr = (alloc.documentType || 'Invoice').toUpperCase();
                                    const docNum = alloc.documentNumber || `ID: ${String(alloc.documentId).slice(-6)}`;
                                    const amt = Number(alloc.amount || 0);

                                    return (
                                        <tr key={idx} style={{ verticalAlign: 'top', background: 'transparent' }}>
                                            <td style={{ padding: '6px 4px 2px 0', lineHeight: 1.45, background: 'transparent', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                                                <div style={{ fontWeight: 500, color: '#0f172a' }}>
                                                    Payment Received — Settlement for {docTypeStr} {docNum}
                                                </div>
                                                <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>
                                                    Payment Method: {methodLabel}{methodDetails ? ` (${methodDetails})` : ''}
                                                    {alloc.docTotal ? ` · Doc Total: ${fmt(alloc.docTotal)}` : ''}
                                                    {alloc.balanceDue !== undefined && alloc.balanceDue >= 0 ? ` · Remaining Due: ${fmt(alloc.balanceDue)}` : ''}
                                                </div>
                                            </td>
                                            <td style={{ padding: '6px 8px 2px', textAlign: 'right', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 12, color: '#1e293b', background: 'transparent', width: 95, whiteSpace: 'nowrap' }}>
                                                {fmt(amt)}
                                            </td>
                                            <td style={{ padding: '6px 8px 2px', textAlign: 'center', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 12, color: '#1e293b', background: 'transparent', width: 55, whiteSpace: 'nowrap' }}>
                                                1
                                            </td>
                                            <td style={{ padding: '6px 0 2px 8px', textAlign: 'right', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 12, color: '#1e293b', background: 'transparent', width: 105, whiteSpace: 'nowrap' }}>
                                                {fmt(amt)}
                                            </td>
                                        </tr>
                                    );
                                })
                            ) : (
                                <tr style={{ verticalAlign: 'top', background: 'transparent' }}>
                                    <td style={{ padding: '6px 4px 2px 0', lineHeight: 1.45, background: 'transparent', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                                        <div style={{ fontWeight: 500, color: '#0f172a' }}>
                                            {isVoucher ? 'Expense / Voucher Payment' : 'Customer Advance Payment Deposit / Credit on Account'}
                                        </div>
                                        <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>
                                            Payment Method: {methodLabel}{methodDetails ? ` (${methodDetails})` : ''}{payment.notes ? ` · ${payment.notes}` : ''}
                                        </div>
                                    </td>
                                    <td style={{ padding: '6px 8px 2px', textAlign: 'right', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 12, color: '#1e293b', background: 'transparent', width: 95, whiteSpace: 'nowrap' }}>
                                        {fmt(totalAmount)}
                                    </td>
                                    <td style={{ padding: '6px 8px 2px', textAlign: 'center', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 12, color: '#1e293b', background: 'transparent', width: 55, whiteSpace: 'nowrap' }}>
                                        1
                                    </td>
                                    <td style={{ padding: '6px 0 2px 8px', textAlign: 'right', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 12, color: '#1e293b', background: 'transparent', width: 105, whiteSpace: 'nowrap' }}>
                                        {fmt(totalAmount)}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>

                    {/* ── 4. SUBTOTALS + REMARKS + BALANCE DUE ── */}
                    <div style={{ marginTop: 10, paddingTop: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12, fontSize: 12 }}>
                        {/* Left: Remarks & Words */}
                        <div style={{ maxWidth: '48%', lineHeight: 1.6 }}>
                            <div style={{ marginBottom: 4 }}>
                                <span style={{ fontWeight: 500, color: '#64748b' }}>Remarks:</span>
                                <span style={{ marginLeft: 6, color: '#1e293b' }}>
                                    {payment.notes || (allocations.length > 0 ? `Settlement for ${allocations.map(a => a.documentNumber).filter(Boolean).join(', ')}` : 'Payment received with thanks')}
                                </span>
                            </div>

                            <div style={{ marginTop: 4 }}>
                                <span style={{ fontWeight: 500, color: '#64748b' }}>Amount in Words:</span>
                                <div style={{ color: '#0f172a', marginTop: 1, fontSize: 11.5, fontWeight: 500 }}>
                                    {convertNumberToWords(totalAmount)}
                                </div>
                            </div>

                            {payment.bankAccountId && (
                                <div style={{ marginTop: 4, color: '#475569', fontSize: 11 }}>
                                    <span style={{ fontWeight: 500 }}>Deposited To:</span> {payment.bankAccountId.bankName || 'GLX Account'} ({payment.bankAccountId.accountNumber || ''})
                                </div>
                            )}
                        </div>

                        {/* Right: Full Amount, Total Paid Amount, Remaining Balance Due + This Payment box */}
                        <div style={{ minWidth: 290 }}>
                            {/* Full Amount / Total Paid / Balance Due in a small light grey box (no bold) */}
                            <div style={{ padding: '5px 10px', background: '#f8fafc', border: '1px solid #e9eef4', borderRadius: 6, fontSize: 12.5, fontWeight: 400, lineHeight: 1.5, WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
                                {[
                                    ['FULL AMOUNT', fullTotal, '#1e293b', null],
                                    ['TOTAL PAID AMOUNT', totalPaidToDate, '#047857', null],
                                    ['REMAINING BALANCE DUE', balanceDue, '#b91c1c', '1px solid #cbd5e1'],
                                ].map(([label, val, color, borderTop]) => (
                                    <div key={label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontWeight: 400, color, padding: '2px 0', ...(borderTop ? { borderTop, marginTop: 3, paddingTop: 4 } : {}) }}>
                                        <span style={{ fontWeight: 400 }}>{label}</span>
                                        <span style={{ fontWeight: 400, fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{fmt(val)}</span>
                                    </div>
                                ))}
                                {unallocated > 0 && allocations.length > 0 && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 400, marginTop: 3, color: '#475569', fontSize: 11.5, borderTop: '1px dashed #cbd5e1', paddingTop: 3 }}>
                                        <span>UNALLOCATED CREDIT</span>
                                        <span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums' }}>{fmt(unallocated)}</span>
                                    </div>
                                )}
                            </div>

                            {/* THIS PAYMENT in a blue box with its payment method and earlier payments */}
                            <div style={{ marginTop: 14, padding: '7px 10px', background: '#dbeafe', border: '1px solid #60a5fa', borderRadius: 6, color: '#1e3a8a', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 700, fontSize: 13.5 }}>
                                    <span>THIS PAYMENT</span>
                                    <span style={{ fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', fontSize: 15, color: '#1d4ed8' }}>{fmt(thisPaymentApplied)}</span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, fontSize: 11 }}>
                                    <span style={{ color: '#1e40af', fontWeight: 500 }}>Payment Method</span>
                                    {/* Drawn as SVG so the text stays centred in the downloaded PDF (html2canvas
                                        shifts HTML text down with Segoe UI on Windows) */}
                                    <svg width={Math.round(methodLabel.length * 7.4 + 18)} height={17} style={{ display: 'block' }} aria-label={methodLabel}>
                                        <rect x={0} y={0} width="100%" height={17} rx={8.5} ry={8.5} fill="#2563eb" />
                                        <text x="50%" y="50%" dy="0.35em" textAnchor="middle" fill="#ffffff" fontSize={10.5} fontWeight={700} letterSpacing={0.4} fontFamily="Arial, Helvetica, sans-serif">{methodLabel}</text>
                                    </svg>
                                </div>
                                {methodDetails && (
                                    <div style={{ textAlign: 'right', fontSize: 10.5, color: '#1e40af', marginTop: 2 }}>{methodDetails}</div>
                                )}
                                <div style={{ fontSize: 10.5, color: '#3b5b9a', marginTop: 3, borderTop: '1px dashed #93c5fd', paddingTop: 3, display: 'flex', justifyContent: 'space-between', fontVariantNumeric: 'tabular-nums' }}>
                                    <span>Earlier Payments</span>
                                    <span>{fmt(paidEarlier)}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* ── 5. FOOTER: Signatures (left) + QR Code (right) (Immediately after Totals, NOT at page bottom) ── */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingTop: 8, marginTop: 10, pageBreakInside: 'avoid', breakInside: 'avoid' }}>
                        <div>
                            <div style={{ fontSize: 10.5, fontWeight: 400, marginBottom: 2, color: '#475569' }}>
                                Yours Faithfully,
                            </div>
                            <div style={{ fontSize: 12, fontWeight: 600, color: '#0f172a', marginBottom: 16, lineHeight: 1.2 }}>
                                {resolvedCompany?.companyName || 'GLX INDUSTRIES'} - {branchVal}
                            </div>

                            {/* Seal + Signature image area */}
                            <div style={{ position: 'relative', minHeight: 56, marginTop: 8, marginBottom: 4 }}>
                                {activeSeal && (
                                    <img
                                        src={activeSeal}
                                        alt="Official Company Seal"
                                        style={{ 
                                            position: 'absolute', 
                                            bottom: 4, 
                                            left: 135, 
                                            width: 58, 
                                            height: 58, 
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
                                        style={{ 
                                            height: 44, 
                                            maxWidth: 160, 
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
                                <div style={{ fontSize: 13, letterSpacing: 0.8, color: '#94a3b8', lineHeight: 0.8, position: 'relative', zIndex: 2 }}>
                                    ............................................................
                                </div>
                            </div>
                            <div style={{ fontSize: 10.5, color: '#334155', marginTop: 4, fontWeight: 500 }}>
                                Authorized Signature ({signerName})
                            </div>

                            {/* Print timestamp in neutral clean font */}
                            <div style={{ fontSize: 9.5, color: '#64748b', fontFamily: DOCUMENT_FONT_FAMILY, fontVariantNumeric: 'tabular-nums', marginTop: 4, fontWeight: 500 }}>
                                Printed at &nbsp;&nbsp;&nbsp;&nbsp; {printTimestamp}
                            </div>
                        </div>

                        {/* QR Code */}
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '6px 6px 4px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff' }}>
                            <QRCodeSVG value={qrString} size={80} level="M" />
                            <div style={{ fontSize: 8.5, color: '#64748b', marginTop: 3, letterSpacing: 0.3 }}>Scan to verify</div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
});

PaymentReceiptPrintView.displayName = 'PaymentReceiptPrintView';
export default PaymentReceiptPrintView;
