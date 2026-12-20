import React, { forwardRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useAuthStore } from '../../store/authStore';
import { exportElementToPDF, printElementAsPDF } from '../../utils/dataExport';
import { DOCUMENT_FONT_FAMILY } from './PaymentReceiptPrintView';

// Salary Advance receipt (v91, Dilum): same look as the Payment Receipt (letterhead, title bar,
// party + meta block, one-line table, amount in words, signatures, QR), for an advance paid to an employee.

const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// 'YYYY-MM-DD' -> '06 Dec 2026' (string maths only, so the day never shifts)
export const fmtDay = (d) => {
    const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '-';
};
export const fmtSalaryMonth = (ym) => {
    const m = String(ym || '').match(/^(\d{4})-(\d{2})/);
    return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '-';
};
export const METHOD_LABELS = { cash: 'CASH', bank_transfer: 'BANK TRANSFER', cheque: 'CHEQUE' };

const numberToWords = (amount) => {
    const num = Math.floor(Math.abs(amount || 0));
    if (num === 0) return 'Sri Lankan Rupees Zero Only';
    const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const w = (n) => {
        if (n < 20) return a[n];
        if (n < 100) return b[Math.floor(n / 10)] + (n % 10 ? ' ' + a[n % 10] : '');
        if (n < 1000) return w(Math.floor(n / 100)) + ' Hundred' + (n % 100 ? ' and ' + w(n % 100) : '');
        if (n < 100000) return w(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 ? ' ' + w(n % 1000) : '');
        if (n < 10000000) return w(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 ? ' ' + w(n % 100000) : '');
        return w(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 ? ' ' + w(n % 10000000) : '');
    };
    const cents = Math.round(((amount || 0) - num) * 100);
    return `Sri Lankan Rupees ${w(num)}${cents > 0 ? ` and ${w(cents)} Cents` : ''} Only`;
};

export const salaryAdvanceFileName = (rec, noHeader = false) => {
    const name = String(rec?.employeeName || 'Employee').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
    return `Salary_Advance_${rec?.receiptNumber || 'receipt'}_${name}${noHeader ? '_no_header' : ''}.pdf`;
};

const SalaryAdvanceReceiptView = forwardRef(({ record, company = {}, hideToolbar = false }, ref) => {
    const { user: currentUser } = useAuthStore();
    const [showHeader, setShowHeader] = useState(true);
    if (!record) return null;

    const emp = record.employeeId && typeof record.employeeId === 'object' ? record.employeeId : {};
    const empName = record.employeeName || emp.fullName || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Employee';
    const empCode = record.employeeCode || emp.employeeCode || emp.payrollNumber || '-';
    const dept = emp.departmentId?.name || '';
    const desig = emp.designationId?.title || emp.designationId?.name || '';
    const methodLabel = METHOD_LABELS[record.paymentMethod] || 'CASH';
    const bank = record.bankAccountId && typeof record.bankAccountId === 'object' ? record.bankAccountId : null;
    const createdBy = record.createdBy && typeof record.createdBy === 'object' ? record.createdBy : null;
    const signerName = (createdBy?.firstName ? `${createdBy.firstName} ${createdBy.lastName || ''}`.trim() : null)
        || createdBy?.name || currentUser?.fullName || company.bossName || 'Managing Director';
    const signature = createdBy?.signature || company.bossSignature || '';
    const deductedBy = record.deductedSalaryPaymentId && typeof record.deductedSalaryPaymentId === 'object' ? record.deductedSalaryPaymentId : null;
    const isCancelled = record.status === 'cancelled';
    const statusText = isCancelled ? 'DELETED' : record.isDeducted ? 'DEDUCTED FROM SALARY' : 'TO BE DEDUCTED FROM SALARY';
    const qr = typeof window !== 'undefined' ? `${window.location.origin}/hr/salary-advance-records?receipt=${record.receiptNumber}` : record.receiptNumber;

    const onPrint = () => ref?.current && printElementAsPDF(ref.current);
    const onDownload = () => ref?.current && exportElementToPDF(ref.current, salaryAdvanceFileName(record, !showHeader));

    const label = { fontWeight: 600, color: '#475569' };
    const btn = (bg, color = '#fff', border = 'none') => ({ padding: '5px 14px', borderRadius: 7, fontWeight: 600, fontSize: 11.5, cursor: 'pointer', border, background: bg, color });

    return (
        <div style={{ fontFamily: DOCUMENT_FONT_FAMILY, color: '#111', background: '#fff', width: '100%', maxWidth: 'calc(210mm - 0.4in)', margin: '0 auto', fontSize: 12 }}>
            {!hideToolbar && (
                <div className="no-print" style={{ marginBottom: 12, padding: '8px 12px', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 11.5 }}>
                    <div><span style={label}>Document Type:</span> <b>SALARY ADVANCE RECEIPT</b></div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button type="button" onClick={() => setShowHeader(p => !p)} style={btn(showHeader ? '#fff' : '#b45309', showHeader ? '#374151' : '#fff', '1px solid #cbd5e1')}>
                            {showHeader ? 'With Header (Letterhead)' : '✓ Without Header (Pre-printed)'}
                        </button>
                        <button type="button" onClick={onPrint} style={btn('#059669')} title="Print this receipt">🖨️ Print Receipt</button>
                        <button type="button" onClick={onDownload} style={btn('#2563eb')} title="Download PDF">📥 Download PDF</button>
                    </div>
                </div>
            )}

            <div ref={ref} className="receipt-print-wrapper" style={{ width: '100%', maxWidth: '200mm', margin: '0 auto' }}>
                <div className="receipt-print-page print-container single-page-doc" style={{ background: '#fff', padding: showHeader ? '16px 20px' : '28mm 20px 16px 20px', boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 8, position: 'relative' }}>
                    {showHeader && (
                        <div style={{ borderBottom: '1.5px solid #444', paddingBottom: 10, marginBottom: 14 }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                <tbody>
                                    <tr>
                                        <td style={{ width: 79, verticalAlign: 'top', padding: 0 }}>
                                            <img src="/logo.jpg" alt="GLX Logo" style={{ width: 78.75, height: 78.75, display: 'block', objectFit: 'contain', marginTop: 4.75 }} />
                                        </td>
                                        <td style={{ verticalAlign: 'top', paddingLeft: 14 }}>
                                            <div style={{ fontWeight: 700, fontSize: 16.5, letterSpacing: 0.4, lineHeight: 1.15, color: '#0f172a' }}>GLX TRUCK BODY ENGINEERS</div>
                                            <div style={{ fontSize: 9.5, fontWeight: 500, letterSpacing: 0.6, lineHeight: 1.3, color: '#475569', marginBottom: 5 }}>ALUMINIUM, STEEL &amp; FREEZER BOX MANUFACTURE</div>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, fontSize: 11, lineHeight: 1.55, color: '#334155' }}>
                                                <div>No.14, Negambo Road,<br />Thudella, Ja-Ela,<br />Sri Lanka.<br />(11350)</div>
                                                <div>No.2020/3L, 2, Seeduwa Road,<br />Kotugoda, Ja-Ela.<br />Sri Lanka.<br />(11390)</div>
                                                <div>
                                                    <div><span style={{ display: 'inline-block', width: 48, ...label, fontWeight: 500 }}>Mobile</span> : 071 6666 888</div>
                                                    <div><span style={{ display: 'inline-block', width: 48, ...label, fontWeight: 500 }}>Tel</span> : 011 740 4446</div>
                                                    <div><span style={{ display: 'inline-block', width: 48, ...label, fontWeight: 500 }}>Email</span> : glx.engi@gmail.com</div>
                                                    <div><span style={{ display: 'inline-block', width: 48, ...label, fontWeight: 500 }}>Web</span> : {company.companyWebsite || 'www.glxgroup.lk'}</div>
                                                </div>
                                            </div>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    )}

                    <div style={{ margin: '10px 0 14px', height: 30, background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <span style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: '2px', color: '#0f172a' }}>SALARY ADVANCE RECEIPT</span>
                    </div>

                    {isCancelled && (
                        <div style={{ textAlign: 'center', color: '#b91c1c', fontWeight: 700, fontSize: 13, marginBottom: 8, letterSpacing: 2 }}>*** DELETED ***</div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14, fontSize: 12.5 }}>
                        <div style={{ maxWidth: '54%', lineHeight: 1.55 }}>
                            <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 3, letterSpacing: 0.4, color: '#475569' }}>PAID TO / EMPLOYEE</div>
                            <div style={{ fontWeight: 700, fontSize: 13.5, color: '#0f172a' }}>{empName}</div>
                            <div style={{ fontSize: 12, color: '#334155' }}>Employee ID: {empCode}</div>
                            {(desig || dept) && <div style={{ fontSize: 12, color: '#334155' }}>{[desig, dept].filter(Boolean).join(' · ')}</div>}
                            {emp.phone && <div style={{ fontSize: 12, color: '#334155' }}>{emp.phone}</div>}
                        </div>
                        <div style={{ minWidth: 250 }}>
                            {[
                                ['Receipt No.', record.receiptNumber || '-'],
                                ['Date', fmtDay(record.dateString)],
                                ['Salary Month', fmtSalaryMonth(record.salaryMonth || record.salaryPeriodStart)],
                                ['Salary Range', `${fmtDay(record.salaryPeriodStart)} - ${fmtDay(record.salaryPeriodEnd)}`],
                                ['Method', `${methodLabel}${record.reference ? ` (${record.reference})` : ''}`],
                            ].map(([l, v]) => (
                                <div key={l} style={{ display: 'grid', gridTemplateColumns: '100px 1fr', columnGap: 4, lineHeight: 1.6 }}>
                                    <span style={label}>{l}</span>
                                    <span style={{ color: '#0f172a', fontWeight: 500 }}>&nbsp;&nbsp;{v}</span>
                                </div>
                            ))}
                        </div>
                    </div>

                    <table className="no-zebra print-table" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 12, marginBottom: 4 }}>
                        <colgroup><col /><col style={{ width: 120 }} /></colgroup>
                        <thead>
                            <tr style={{ borderBottom: '1px solid #cbd5e1' }}>
                                <th style={{ padding: '6px 4px 6px 0', textAlign: 'left', fontWeight: 500, fontSize: 11.5, letterSpacing: 0.4, color: '#475569' }}>DESCRIPTION</th>
                                <th style={{ padding: '6px 0 6px 8px', textAlign: 'right', fontWeight: 500, fontSize: 11.5, letterSpacing: 0.4, color: '#475569' }}>AMOUNT</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr style={{ verticalAlign: 'top' }}>
                                <td style={{ padding: '6px 4px 2px 0', lineHeight: 1.45 }}>
                                    <div style={{ fontWeight: 500, color: '#0f172a' }}>Salary Advance for {fmtSalaryMonth(record.salaryMonth || record.salaryPeriodStart)} salary ({fmtDay(record.salaryPeriodStart)} - {fmtDay(record.salaryPeriodEnd)})</div>
                                    <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>
                                        Payment Method: {methodLabel}{bank ? ` · ${bank.bankName || ''} ${bank.accountNumber || ''}` : ''} · This amount is taken off the salary of this range
                                    </div>
                                </td>
                                <td style={{ padding: '6px 0 2px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(record.amount)}</td>
                            </tr>
                        </tbody>
                    </table>

                    <div style={{ marginTop: 10, paddingTop: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12, fontSize: 12 }}>
                        <div style={{ maxWidth: '50%', lineHeight: 1.6 }}>
                            <div><span style={{ fontWeight: 500, color: '#64748b' }}>Remarks:</span> <span style={{ color: '#1e293b' }}>{record.notes || 'Salary advance paid to the employee'}</span></div>
                            <div style={{ marginTop: 4 }}>
                                <span style={{ fontWeight: 500, color: '#64748b' }}>Amount in Words:</span>
                                <div style={{ color: '#0f172a', fontSize: 11.5, fontWeight: 500 }}>{numberToWords(record.amount)}</div>
                            </div>
                        </div>
                        <div style={{ minWidth: 270 }}>
                            <div style={{ padding: '7px 10px', background: '#ede9fe', border: '1px solid #a78bfa', borderRadius: 6, color: '#4c1d95', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 700, fontSize: 13.5 }}>
                                    <span>SALARY ADVANCE</span>
                                    <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: 15, color: '#5b21b6' }}>{fmt(record.amount)}</span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 11 }}>
                                    <span>Status</span><span style={{ fontWeight: 700 }}>{statusText}</span>
                                </div>
                                {deductedBy && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2, fontSize: 10.5, borderTop: '1px dashed #c4b5fd', paddingTop: 3 }}>
                                        <span>Salary Voucher</span><span>{deductedBy.voucherNumber}{deductedBy.paymentDateString ? ` · ${fmtDay(deductedBy.paymentDateString)}` : ''}</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', paddingTop: 8, marginTop: 10, gap: 16, pageBreakInside: 'avoid' }}>
                        <div>
                            <div style={{ fontSize: 10.5, color: '#475569', marginBottom: 2 }}>Yours Faithfully,</div>
                            <div style={{ fontSize: 12, fontWeight: 600, color: '#0f172a', marginBottom: 8 }}>{company.companyName || 'GLX INDUSTRIES'}</div>
                            <div style={{ position: 'relative', minHeight: 50 }}>
                                {company.companySeal && <img src={company.companySeal} alt="Company Seal" style={{ position: 'absolute', bottom: 2, left: 120, width: 54, height: 54, objectFit: 'contain', opacity: 0.82 }} />}
                                {signature ? <img src={signature} alt="Signature" style={{ height: 42, maxWidth: 150, objectFit: 'contain', display: 'block', position: 'relative' }} /> : <div style={{ height: 40 }} />}
                                <div style={{ fontSize: 13, letterSpacing: 0.8, color: '#94a3b8', lineHeight: 0.8 }}>..................................................</div>
                            </div>
                            <div style={{ fontSize: 10.5, color: '#334155', marginTop: 4, fontWeight: 500 }}>Authorized Signature ({signerName})</div>
                        </div>
                        <div>
                            <div style={{ height: 50 }} />
                            <div style={{ fontSize: 13, letterSpacing: 0.8, color: '#94a3b8', lineHeight: 0.8 }}>..................................................</div>
                            <div style={{ fontSize: 10.5, color: '#334155', marginTop: 4, fontWeight: 500 }}>Received By ({empName})</div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '6px 6px 4px', border: '1px solid #e2e8f0', borderRadius: 6 }}>
                            <QRCodeSVG value={qr} size={72} level="M" />
                            <div style={{ fontSize: 8.5, color: '#64748b', marginTop: 3 }}>{record.receiptNumber}</div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
});

SalaryAdvanceReceiptView.displayName = 'SalaryAdvanceReceiptView';
export default SalaryAdvanceReceiptView;
