import React, { forwardRef } from 'react';

/**
 * Payment ledger for one quotation / estimate / invoice:
 * document total, then every payment (and refund) with the running balance.
 *
 * Each A4 page is its own `.single-page-doc` so generateElementPDF puts each one on
 * exactly one PDF page (never sliced). Rows are one line high, so pages are split by row count.
 */

export const LEDGER_FONT_FAMILY = "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', Arial, sans-serif";

// Rows per page. Row height is fixed (single line), so counts keep every page inside A4.
export const LEDGER_ROWS_FIRST_PAGE = 24;
export const LEDGER_ROWS_OTHER_PAGE = 34;
// Space the totals + signature block needs, counted in rows
export const LEDGER_SUMMARY_ROWS = 6;

const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtDate = (d) => {
    if (!d) return '—';
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return '—';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${String(dt.getDate()).padStart(2, '0')}/${months[dt.getMonth()]}/${dt.getFullYear()}`;
};

const fmtBalance = (n) => {
    const v = Number(n || 0);
    if (v < 0) return `(${fmt(-v)}) CR`;
    return fmt(v);
};

const METHOD_LABELS = { cash: 'Cash', cheque: 'Cheque', bank_transfer: 'Bank Transfer', online: 'Online', card: 'Card' };
const methodLabel = (m) => (m ? (METHOD_LABELS[m] || String(m).replace(/_/g, ' ')) : '');

const DOC_LABELS = {
    invoice: 'Invoice',
    proforma_invoice: 'Proforma Invoice',
    quotation: 'Quotation',
    estimate: 'Estimate',
};

/** Split ledger rows into pages, keeping room for the totals block on the last page. */
export function paginateLedgerRows(rows) {
    const pages = [];
    let i = 0;
    while (i < rows.length) {
        const cap = pages.length === 0 ? LEDGER_ROWS_FIRST_PAGE : LEDGER_ROWS_OTHER_PAGE;
        pages.push(rows.slice(i, i + cap));
        i += cap;
    }
    if (pages.length === 0) pages.push([]);
    const lastIdx = pages.length - 1;
    const lastCap = lastIdx === 0 ? LEDGER_ROWS_FIRST_PAGE : LEDGER_ROWS_OTHER_PAGE;
    if (pages[lastIdx].length > lastCap - LEDGER_SUMMARY_ROWS) {
        // Totals don't fit under the last rows: carry the last 2 rows over with the totals
        // (never leave a page with only the totals on it)
        const last = pages[lastIdx];
        const carry = Math.min(2, last.length);
        pages[lastIdx] = last.slice(0, last.length - carry);
        pages.push(last.slice(last.length - carry));
        if (pages[lastIdx].length === 0) pages.splice(lastIdx, 1);
    }
    return pages;
}

const cell = {
    padding: '0 6px',
    height: 26,
    lineHeight: '26px',
    borderBottom: '1px solid #e2e8f0',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    fontSize: 11,
};
const head = {
    ...cell,
    height: 28,
    lineHeight: '28px',
    background: '#f1f5f9',
    borderBottom: '1.5px solid #334155',
    fontWeight: 700,
    fontSize: 10.5,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    color: '#0f172a',
};
const num = { textAlign: 'right', fontFamily: 'Consolas, "Courier New", monospace' };

function Letterhead({ companyInfo }) {
    return (
        <div style={{ borderBottom: '1.5px solid #444', paddingBottom: 10, marginBottom: 12 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <tbody>
                    <tr>
                        <td style={{ width: 79, verticalAlign: 'top', padding: 0 }}>
                            <img src="/logo.jpg" alt="GLX Logo" style={{ width: 78.75, height: 78.75, display: 'block', objectFit: 'contain', marginTop: 4.75 }} />
                        </td>
                        <td style={{ verticalAlign: 'top', paddingLeft: 14 }}>
                            <div style={{ fontWeight: 700, fontSize: 16.5, letterSpacing: 0.4, lineHeight: 1.15, color: '#0f172a' }}>
                                GLX TRUCK BODY ENGINEERS
                            </div>
                            <div style={{ fontSize: 9.5, fontWeight: 500, letterSpacing: 0.6, lineHeight: 1.3, color: '#475569', marginBottom: 5 }}>
                                ALUMINIUM, STEEL &amp; FREEZER BOX MANUFACTURE
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, fontSize: 11, lineHeight: 1.55, color: '#334155' }}>
                                <div>No.14, Negambo Road,<br />Thudella, Ja-Ela,<br />Sri Lanka.<br />(11350)</div>
                                <div>No.2020/3L, 2, Seeduwa Road,<br />Kotugoda, Ja-Ela.<br />Sri Lanka.<br />(11390)</div>
                                <div>
                                    <div><span style={{ display: 'inline-block', width: 48, color: '#475569' }}>Mobile</span> : 071 6666 888</div>
                                    <div><span style={{ display: 'inline-block', width: 48, color: '#475569' }}>Tel</span> : 011 740 4446</div>
                                    <div><span style={{ display: 'inline-block', width: 48, color: '#475569' }}>Email</span> : glx.engi@gmail.com</div>
                                    <div><span style={{ display: 'inline-block', width: 48, color: '#475569' }}>Web</span> : {companyInfo?.companyWebsite || 'www.glxgroup.lk'}</div>
                                </div>
                            </div>
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>
    );
}

const PaymentLedgerPrintView = forwardRef(({ ledger, companyInfo, showLetterhead = true }, ref) => {
    if (!ledger) return null;
    const { document: doc = {}, entries = [], totals = {} } = ledger;
    const docLabel = DOC_LABELS[doc.type] || 'Document';

    // First row is the document total (the amount owed), then each payment
    const rows = [
        {
            key: 'opening',
            date: doc.date,
            ref: doc.number,
            description: `${docLabel} total`,
            method: '',
            debit: doc.grandTotal,
            credit: 0,
            balance: doc.grandTotal,
            isOpening: true,
        },
        ...entries.map((e, idx) => ({
            key: e.paymentId || `row-${idx}`,
            date: e.date,
            ref: e.paymentNumber,
            description: e.description,
            method: [methodLabel(e.method), e.reference].filter(Boolean).join(' · '),
            debit: e.debit,
            credit: e.credit,
            balance: e.balance,
        })),
    ];

    const pages = paginateLedgerRows(rows);
    const printedAt = new Date();

    return (
        <div ref={ref} className="ledger-print-wrapper" style={{ width: '100%', maxWidth: '200mm', margin: '0 auto', fontFamily: LEDGER_FONT_FAMILY, color: '#111' }}>
            {pages.map((pageRows, pageIdx) => {
                const isFirst = pageIdx === 0;
                const isLast = pageIdx === pages.length - 1;
                return (
                    <div
                        key={pageIdx}
                        className="ledger-print-page single-page-doc"
                        data-ledger-page={pageIdx + 1}
                        style={{
                            background: '#fff',
                            padding: isFirst && !showLetterhead ? '28mm 20px 16px 20px' : '16px 20px',
                            width: '100%',
                            minWidth: 740,
                            boxSizing: 'border-box',
                            margin: '0 auto 24px auto',
                            border: '1px solid #cbd5e1',
                            borderRadius: 8,
                            fontFamily: LEDGER_FONT_FAMILY,
                        }}
                    >
                        {isFirst && showLetterhead && <Letterhead companyInfo={companyInfo} />}

                        {/* Title bar */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 4, padding: '6px 12px', marginBottom: 12 }}>
                            <span style={{ fontWeight: 800, fontSize: 15, letterSpacing: 1.5, color: '#0f172a' }}>PAYMENT LEDGER</span>
                            <span style={{ fontSize: 11, color: '#475569', fontWeight: 600 }}>
                                {docLabel} {doc.number}{pages.length > 1 ? `  ·  Page ${pageIdx + 1} of ${pages.length}` : ''}
                            </span>
                        </div>

                        {/* Document / customer details (first page only) */}
                        {isFirst && (
                            <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 12, fontSize: 11.5 }}>
                                <tbody>
                                    <tr>
                                        <td style={{ width: '50%', verticalAlign: 'top', paddingRight: 12 }}>
                                            <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 3 }}>Customer</div>
                                            <div style={{ fontWeight: 700, fontSize: 12.5 }}>{doc.customerName || '—'}</div>
                                            {doc.customerPhone && <div style={{ color: '#334155' }}>Tel: {doc.customerPhone}</div>}
                                            {doc.vehicleNo && <div style={{ color: '#334155' }}>Vehicle No: {doc.vehicleNo}</div>}
                                        </td>
                                        <td style={{ width: '50%', verticalAlign: 'top' }}>
                                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
                                                <tbody>
                                                    <tr><td style={{ color: '#64748b', padding: '1px 0' }}>{docLabel} No</td><td style={{ fontWeight: 700, textAlign: 'right' }}>{doc.number || '—'}</td></tr>
                                                    <tr><td style={{ color: '#64748b', padding: '1px 0' }}>{docLabel} Date</td><td style={{ textAlign: 'right' }}>{fmtDate(doc.date)}</td></tr>
                                                    {doc.linkedDocuments?.length > 0 && (
                                                        <tr><td style={{ color: '#64748b', padding: '1px 0' }}>Linked</td><td style={{ textAlign: 'right' }}>{doc.linkedDocuments.join(', ')}</td></tr>
                                                    )}
                                                    <tr><td style={{ color: '#64748b', padding: '1px 0' }}>Printed On</td><td style={{ textAlign: 'right' }}>{fmtDate(printedAt)}</td></tr>
                                                </tbody>
                                            </table>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        )}

                        {/* Ledger table */}
                        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                            <colgroup>
                                <col style={{ width: 82 }} />
                                <col style={{ width: 112 }} />
                                <col />
                                <col style={{ width: 88 }} />
                                <col style={{ width: 88 }} />
                                <col style={{ width: 104 }} />
                            </colgroup>
                            <thead>
                                <tr>
                                    <th style={{ ...head, textAlign: 'left' }}>Date</th>
                                    <th style={{ ...head, textAlign: 'left' }}>Ref No</th>
                                    <th style={{ ...head, textAlign: 'left' }}>Description</th>
                                    <th style={{ ...head, textAlign: 'right' }}>Debit</th>
                                    <th style={{ ...head, textAlign: 'right' }}>Credit</th>
                                    <th style={{ ...head, textAlign: 'right' }}>Balance</th>
                                </tr>
                            </thead>
                            <tbody>
                                {pageRows.map((r) => (
                                    <tr key={r.key} data-ledger-row="1" style={r.isOpening ? { background: '#f8fafc' } : undefined}>
                                        <td style={cell}>{fmtDate(r.date)}</td>
                                        <td style={{ ...cell, fontWeight: 600 }}>{r.ref || '—'}</td>
                                        <td style={cell} title={r.method ? `${r.description} (${r.method})` : r.description}>
                                            <span style={{ fontWeight: r.isOpening ? 700 : 500 }}>{r.description}</span>
                                            {r.method && <span style={{ color: '#64748b' }}> — {r.method}</span>}
                                        </td>
                                        <td style={{ ...cell, ...num }}>{r.debit ? fmt(r.debit) : ''}</td>
                                        <td style={{ ...cell, ...num, color: r.credit ? '#047857' : undefined }}>{r.credit ? fmt(r.credit) : ''}</td>
                                        <td style={{ ...cell, ...num, fontWeight: 700 }}>{fmtBalance(r.balance)}</td>
                                    </tr>
                                ))}
                                {isLast && entries.length === 0 && (
                                    <tr>
                                        <td colSpan={6} style={{ ...cell, textAlign: 'center', color: '#64748b', fontStyle: 'italic' }}>
                                            No payments recorded for this {docLabel.toLowerCase()} yet.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>

                        {!isLast && (
                            <div style={{ textAlign: 'right', fontSize: 10.5, color: '#64748b', marginTop: 6 }}>Continued on next page…</div>
                        )}

                        {/* Totals + signature (last page) */}
                        {isLast && (
                            <div data-ledger-summary="1">
                                <table style={{ width: 300, marginLeft: 'auto', marginTop: 12, borderCollapse: 'collapse', fontSize: 12 }}>
                                    <tbody>
                                        <tr>
                                            <td style={{ padding: '3px 6px', color: '#475569' }}>{docLabel} Total</td>
                                            <td style={{ padding: '3px 6px', ...num }}>LKR {fmt(totals.documentTotal)}</td>
                                        </tr>
                                        <tr>
                                            <td style={{ padding: '3px 6px', color: '#475569' }}>Total Paid</td>
                                            <td style={{ padding: '3px 6px', ...num, color: '#047857' }}>LKR {fmt(totals.totalPaid)}</td>
                                        </tr>
                                        {totals.totalRefunded > 0 && (
                                            <tr>
                                                <td style={{ padding: '3px 6px', color: '#475569' }}>Refunded</td>
                                                <td style={{ padding: '3px 6px', ...num }}>LKR {fmt(totals.totalRefunded)}</td>
                                            </tr>
                                        )}
                                        <tr>
                                            <td style={{ padding: '6px', fontWeight: 800, borderTop: '1.5px solid #0f172a', borderBottom: '3px double #0f172a' }}>Balance Due</td>
                                            <td style={{ padding: '6px', ...num, fontWeight: 800, borderTop: '1.5px solid #0f172a', borderBottom: '3px double #0f172a' }}>LKR {fmtBalance(totals.balanceDue)}</td>
                                        </tr>
                                    </tbody>
                                </table>

                                <table style={{ width: '100%', marginTop: 36, borderCollapse: 'collapse', fontSize: 11 }}>
                                    <tbody>
                                        <tr>
                                            <td style={{ width: '50%', color: '#64748b', verticalAlign: 'bottom' }}>
                                                This is a summary of all payments recorded for this {docLabel.toLowerCase()}.
                                            </td>
                                            <td style={{ width: '50%', textAlign: 'right', verticalAlign: 'bottom' }}>
                                                <div style={{ display: 'inline-block', minWidth: 180, borderTop: '1px dotted #334155', paddingTop: 4, textAlign: 'center', color: '#334155' }}>
                                                    Authorized Signature
                                                </div>
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
});

PaymentLedgerPrintView.displayName = 'PaymentLedgerPrintView';

export default PaymentLedgerPrintView;
