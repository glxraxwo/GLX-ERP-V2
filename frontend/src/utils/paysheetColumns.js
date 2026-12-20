// Single source of truth for the columns of the printed / downloaded Employee Payment Sheet.
//
// RULE: every paysheet output (Download PDF, Print, Print Preview, hidden print layout) builds its
// header AND its value cells from this list. Never hard-code a header list or an alignment in the
// page itself, so a header can never drift away from the values under it.
// To add a column: add one entry here (label, align, widths) and its value in the page's
// paysheetRowCells(). Run `npm run test:paysheet` afterwards.
//
//   align    : 'left' | 'center' | 'right'  (times centred, money right-aligned)
//   pdfWidth : column width in mm for the jsPDF table (all widths must add up to PDF_TABLE_WIDTH)
//   pct      : column width in % for the HTML tables (must add up to 100)

export const PDF_TABLE_LEFT = 15;
export const PDF_TABLE_WIDTH = 180;

export const PAYSHEET_COLUMNS = Object.freeze([
    { key: 'date', label: 'Date', align: 'left', pdfWidth: 28, pct: 16 },
    { key: 'in', label: 'IN', align: 'center', pdfWidth: 22, pct: 12 },
    { key: 'out', label: 'OUT', align: 'center', pdfWidth: 22, pct: 12 },
    { key: 'hours', label: 'HOURS', align: 'center', pdfWidth: 22, pct: 12 },
    { key: 'daySalary', label: 'DAY SALARY', align: 'right', pdfWidth: 29, pct: 16 },
    { key: 'advance', label: 'ADVANCE', align: 'right', pdfWidth: 28, pct: 16 },
    { key: 'deduction', label: 'DEDUCTION', align: 'right', pdfWidth: 29, pct: 16 }
]);

export const ALIGN_CLASS = Object.freeze({ left: 'text-left', center: 'text-center', right: 'text-right' });

// jsPDF autoTable: the header row does NOT inherit columnStyles.halign, so each header cell
// carries its own alignment here.
export const paysheetPdfHead = () => [
    PAYSHEET_COLUMNS.map(c => ({ content: c.label, styles: { halign: c.align } }))
];

export const paysheetPdfColumnStyles = () => Object.fromEntries(
    PAYSHEET_COLUMNS.map((c, i) => [i, { cellWidth: c.pdfWidth, halign: c.align }])
);

// Turns a { key: value } object into the cell array in column order.
export const paysheetCellsInOrder = (cellsByKey) => PAYSHEET_COLUMNS.map(c => cellsByKey[c.key] ?? '');

// x position (mm) where a column starts in the PDF table (used to line the totals up with the table).
export const paysheetPdfColumnX = (key) => {
    let x = PDF_TABLE_LEFT;
    for (const c of PAYSHEET_COLUMNS) {
        if (c.key === key) return x;
        x += c.pdfWidth;
    }
    throw new Error(`Unknown paysheet column: ${key}`);
};

// Returns a list of problems with the column setup (empty = OK). Used by the regression test.
export const validatePaysheetColumns = () => {
    const problems = [];
    const keys = new Set();
    for (const c of PAYSHEET_COLUMNS) {
        if (keys.has(c.key)) problems.push(`duplicate key ${c.key}`);
        keys.add(c.key);
        if (!ALIGN_CLASS[c.align]) problems.push(`${c.key}: bad align "${c.align}"`);
        if (!(c.pdfWidth > 0)) problems.push(`${c.key}: pdfWidth missing`);
        if (!(c.pct > 0)) problems.push(`${c.key}: pct missing`);
    }
    const pdfSum = PAYSHEET_COLUMNS.reduce((s, c) => s + c.pdfWidth, 0);
    if (Math.abs(pdfSum - PDF_TABLE_WIDTH) > 0.01) problems.push(`pdf widths add up to ${pdfSum}mm, must be ${PDF_TABLE_WIDTH}mm`);
    const pctSum = PAYSHEET_COLUMNS.reduce((s, c) => s + c.pct, 0);
    if (Math.abs(pctSum - 100) > 0.01) problems.push(`html widths add up to ${pctSum}%, must be 100%`);
    return problems;
};

// ---------------------------------------------------------------------------------------------
// Compact top part of the paysheet (title (no logo, Dilum 2026-12-19), Name / Salary Per Hour / Dates + Days Worked / Leaves /
// Total Hours as plain text; Dilum 2026-12-19: no boxes/cards).
//
// RULE: Download PDF, Print and Print Preview all take their header sizes from PAYSHEET_HEADER.
// Never put header sizes in the page itself. Dilum (2026-12-19) wants this part kept small;
// `npm run test:paysheet` fails if the PDF header grows past PAYSHEET_HEADER_MAX_PDF_MM.
// ---------------------------------------------------------------------------------------------
export const PAYSHEET_HEADER = Object.freeze({
    // jsPDF, millimetres / points
    pdf: Object.freeze({
        top: 8,              // page top margin
        letterheadTop: 25,   // space left for a pre-printed letterhead ("no header" mode)
        titleTop: 3.5,       // page top margin -> title baseline (no logo on the paysheet)
        titleSize: 9,        // pt
        afterTitle: 2,
        afterRule: 3,
        metaTop: 3.5,        // rule -> first Name line baseline
        metaSize: 8,         // pt
        metaLine: 4,
        metaRows: 4,         // Name, Salary Per Hour, Date From, Date To (left) / Days Worked, Leaves, Total Hours (right)
        metaSepX: 28,        // mm from the left edge of the table
        metaRightX: 110,     // mm from the left edge: right-hand column (Days Worked / Leaves / Total Hours)
        metaRightSepX: 136,
        afterMeta: 4.5
    }),
    // Print / Print Preview (HTML), px / pt
    html: Object.freeze({
        titlePt: 9,
        titleGapPx: 3,
        metaTopPx: 5,
        metaPt: 8,
        metaPadPx: 1,
        metaLabelPx: 110,
        afterMetaPx: 6
    })
});

export const PAYSHEET_HEADER_MAX_PDF_MM = 54;

// Height (mm) of the PDF top part, from the page top to where the day table starts.
export const paysheetPdfHeaderHeight = (letterhead = false) => {
    const h = PAYSHEET_HEADER.pdf;
    const head = h.top + (letterhead ? h.letterheadTop : h.titleTop) + h.afterTitle;
    return head + h.afterRule + h.metaTop + h.metaLine * (h.metaRows - 1) + h.afterMeta;
};

// CSS for the HTML top part. Same class names in the Print iframe and the Print Preview.
export const paysheetHeaderCss = () => {
    const h = PAYSHEET_HEADER.html;
    return `
        .psh-head { text-align: center !important; margin: 0 !important; }
        .psh-title { font-size: ${h.titlePt}pt !important; font-weight: 700 !important; letter-spacing: 0.5px !important; text-transform: uppercase !important; line-height: 1.2 !important; margin: 0 0 ${h.titleGapPx}px 0 !important; color: #000 !important; }
        .psh-rule { border: none !important; border-top: 1px solid #000 !important; width: 100% !important; margin: 0 !important; }
        .psh-meta { width: 100% !important; border-collapse: collapse !important; font-size: ${h.metaPt}pt !important; margin: ${h.metaTopPx}px 0 ${h.afterMetaPx}px 0 !important; color: #000 !important; }
        .psh-meta td { padding: ${h.metaPadPx}px 0 !important; vertical-align: middle !important; }
        .psh-meta-label { font-weight: 700 !important; width: ${h.metaLabelPx}px !important; }
        .psh-meta-sep { font-weight: 700 !important; width: 14px !important; text-align: center !important; }
        .psh-bold { font-weight: 700 !important; }
    `;
};

// ---------------------------------------------------------------------------------------------
// Day table + totals sizes. Dilum (2026-12-19): fit the sheet on ONE A4 page whenever possible.
// A full 31-day month with header, cards and totals must fit on one page; only longer sheets
// spill onto a second page. `npm run test:paysheet` builds a 31-day PDF and fails if it needs 2 pages.
// ---------------------------------------------------------------------------------------------
export const PAYSHEET_TABLE = Object.freeze({
    pdf: Object.freeze({
        fontSize: 8.5,         // pt, day rows
        rowPadV: 1.0,          // mm, top/bottom padding of a day row
        headPadV: 1.3,         // mm, header row
        summaryTop: 4,         // mm, from the table's bottom line to the first total
        summaryFont: 8.5,      // pt
        summaryLine: 4.5,      // mm between totals
        bottomMargin: 8        // mm kept free at the page bottom
    }),
    html: Object.freeze({
        pageMargin: '8mm 12mm 8mm 12mm',
        fontPt: 8.5,
        rowPadPx: 1.5,
        headPadPx: 3,
        summaryPt: 8.5,
        summaryPadPx: 1.5
    })
});

// Height (mm) the PDF totals block needs below the table.
// Rows: Total Salary, Total Advances, Salary Advance (v91), Deductions, [EPF], Net Salary.
export const paysheetPdfSummaryHeight = (withEpf = false) => {
    const t = PAYSHEET_TABLE.pdf;
    return t.summaryTop + t.summaryLine * (withEpf ? 5 : 4) + 2.5;
};

// CSS for the day table and totals in Print / Print Preview (add class psh-table / psh-summary).
export const paysheetBodyCss = () => {
    const t = PAYSHEET_TABLE.html;
    return `
        .psh-table { font-size: ${t.fontPt}pt !important; }
        .psh-table th { padding: ${t.headPadPx}px 6px !important; font-size: ${t.fontPt}pt !important; line-height: 1.2 !important; }
        .psh-table td { padding: ${t.rowPadPx}px 6px !important; font-size: ${t.fontPt}pt !important; line-height: 1.2 !important; }
        .psh-summary { font-size: ${t.summaryPt}pt !important; }
        .psh-summary td { padding: ${t.summaryPadPx}px 0 !important; font-size: ${t.summaryPt}pt !important; line-height: 1.2 !important; }
        .psh-table-end { margin-bottom: 4px !important; }
    `;
};

// ---------------------------------------------------------------------------------------------
// IN / OUT time format on the PDF and Print view only (Dilum 2026-12-19). The on-screen table is not
// affected. '12h' = 08:10 AM / 06:35 PM (default), '24h' = 08:10:00 / 18:35:00.
// ---------------------------------------------------------------------------------------------
export const PAYSHEET_TIME_FORMATS = Object.freeze(['12h', '24h']);
export const PAYSHEET_TIME_FORMAT_DEFAULT = '12h';
export const PAYSHEET_TIME_FORMAT_STORAGE_KEY = 'glx_paysheet_time_format';

export const formatPaysheetTime = (val, fmt = PAYSHEET_TIME_FORMAT_DEFAULT) => {
    const s = String(val ?? '').trim();
    const parts = s ? s.split(':') : [];
    const hNum = Math.min(23, Math.max(0, parseInt(parts[0], 10) || 0));
    const m = String(parseInt(parts[1], 10) || 0).padStart(2, '0');
    if (fmt === '24h') {
        const sec = String(parseInt(parts[2], 10) || 0).padStart(2, '0');
        return `${String(hNum).padStart(2, '0')}:${m}:${sec}`;
    }
    const suffix = hNum < 12 ? 'AM' : 'PM';
    const h12 = hNum % 12 === 0 ? 12 : hNum % 12;
    return `${String(h12).padStart(2, '0')}:${m} ${suffix}`;
};
