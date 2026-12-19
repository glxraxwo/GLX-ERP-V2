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
