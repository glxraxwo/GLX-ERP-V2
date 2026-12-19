// Regression check: paysheet headers must line up with their values (Download PDF, Print, Print Preview).
// Run from the frontend folder:  npm run test:paysheet
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
    PAYSHEET_COLUMNS, validatePaysheetColumns, paysheetPdfHead, paysheetPdfColumnStyles,
    paysheetCellsInOrder, PDF_TABLE_LEFT, PDF_TABLE_WIDTH,
    PAYSHEET_HEADER, PAYSHEET_HEADER_MAX_PDF_MM, paysheetPdfHeaderHeight, paysheetHeaderCss,
    PAYSHEET_TABLE, paysheetPdfSummaryHeight, paysheetBodyCss, formatPaysheetTime, PAYSHEET_TIME_FORMAT_DEFAULT
} from '../../src/utils/paysheetColumns.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const failures = [];
const check = (ok, msg) => { if (!ok) failures.push(msg); };

// 1. Column setup is valid (alignments, widths add up)
for (const p of validatePaysheetColumns()) failures.push(`columns: ${p}`);

// 2. In a real jsPDF table every header cell has the same alignment as the value cells under it
const doc = new jsPDF({ unit: 'mm', format: 'a4' });
const sample = Object.fromEntries(PAYSHEET_COLUMNS.map(c => [c.key, c.align === 'right' ? '1,234.00' : 'x']));
autoTable(doc, {
    startY: 20,
    margin: { left: PDF_TABLE_LEFT, right: 210 - PDF_TABLE_LEFT - PDF_TABLE_WIDTH },
    theme: 'plain',
    head: paysheetPdfHead(),
    body: [paysheetCellsInOrder(sample), paysheetCellsInOrder(sample)],
    columnStyles: paysheetPdfColumnStyles()
});
const table = doc.lastAutoTable;
const headCells = table.head[0].cells;
const bodyCells = table.body[0].cells;
PAYSHEET_COLUMNS.forEach((c, i) => {
    const h = headCells[i]?.styles?.halign;
    const b = bodyCells[i]?.styles?.halign;
    check(h === c.align, `PDF header "${c.label}" is ${h}, should be ${c.align}`);
    check(b === c.align, `PDF values of "${c.label}" are ${b}, should be ${c.align}`);
    check(headCells[i]?.text?.join(' ') === c.label, `PDF header ${i} is "${headCells[i]?.text}", should be "${c.label}"`);
});

// 3. The page builds every printed table from PAYSHEET_COLUMNS (no hard-coded header lists)
const pageFile = path.resolve(here, '../../src/pages/EmployeePaymentRecordSheetPage.jsx');
const src = fs.readFileSync(pageFile, 'utf8');
check(src.includes('head: paysheetPdfHead()'), 'PDF table must use head: paysheetPdfHead()');
check(src.includes('columnStyles: paysheetPdfColumnStyles()'), 'PDF table must use columnStyles: paysheetPdfColumnStyles()');
check(!/head:\s*\[\[/.test(src), 'PDF table has a hard-coded head: [[...]] list');
const printHeaders = src.split('\n').filter(l =>
    /<th\b[^>]*>\s*(Date|IN|OUT|HOURS|DAY SALARY|ADVANCE|DEDUCTION)\s*<\/th>/.test(l) && !l.includes('sticky'));
check(printHeaders.length === 0, `hard-coded paysheet headers found (use PAYSHEET_COLUMNS):\n    ${printHeaders.map(l => l.trim()).join('\n    ')}`);
const mapCount = (src.match(/PAYSHEET_COLUMNS\.map\(/g) || []).length;
check(mapCount >= 4, `expected PDF/Print/Preview/print-layout to map PAYSHEET_COLUMNS (found ${mapCount} uses)`);

// 4. Compact top part (logo, title, cards, Name / Dates) stays small and comes from PAYSHEET_HEADER
const headerH = paysheetPdfHeaderHeight(false);
check(headerH <= PAYSHEET_HEADER_MAX_PDF_MM, `PDF top part is ${headerH}mm, must be <= ${PAYSHEET_HEADER_MAX_PDF_MM}mm (keep the header compact)`);
check(PAYSHEET_HEADER.pdf.titleSize <= 10 && PAYSHEET_HEADER.html.titlePt <= 10, 'title font must stay <= 10pt');
check(PAYSHEET_HEADER.pdf.metaSize <= 9 && PAYSHEET_HEADER.html.metaPt <= 9, 'Name / Date block font must stay <= 9pt');
check(!/undefined|NaN/.test(paysheetHeaderCss()), 'paysheetHeaderCss() has a missing size');
check(src.includes('const H = PAYSHEET_HEADER.pdf;'), 'PDF top part must use PAYSHEET_HEADER.pdf');
check(!src.includes('addImage(logoData') && !src.includes('psh-logo'), 'paysheet must not show the logo (Dilum 2026-12-19)');
const cssUses = (src.match(/paysheetHeaderCss\(\)/g) || []).length;
check(cssUses >= 2, `Print and Print Preview must both use paysheetHeaderCss() (found ${cssUses})`);
const headerUses = (src.match(/\{renderPrintHeader\(\)\}/g) || []).length;
check(headerUses === 2, `Print Preview and print layout must both use renderPrintHeader() (found ${headerUses})`);
check((src.match(/EMPLOYEE PAYMENT SHEET/g) || []).length >= 3, 'EMPLOYEE PAYMENT SHEET title must stay in PDF, Print and Print Preview');
check(!src.includes('roundedRect') && !src.includes('psh-card'), 'Days Worked / Leaves / Total Hours must be plain text, no boxes/cards (Dilum 2026-12-19)');
for (const old of ['class="logo-img"', 'class="sheet-title"', 'class="meta-table"', 'class="stat-cards"']) {
    check(!src.includes(old), `old hard-sized header markup still in the page: ${old}`);
}

// 5. One page: a full 31-day month + header + cards + totals (with EPF) must fit on ONE A4 page
{
    const t = PAYSHEET_TABLE.pdf;
    const month = new jsPDF({ unit: 'mm', format: 'a4' });
    const rows = Array.from({ length: 31 }, (_, i) => paysheetCellsInOrder({
        date: `12/${i + 1}/2026`, in: '08:10:00', out: '18:35:00', hours: '10:25:00',
        daySalary: '3,125.00', advance: '5,000.00', deduction: '-1,200.00'
    }));
    autoTable(month, {
        startY: paysheetPdfHeaderHeight(true), // worst case: letterhead mode (most space at the top),
        margin: { left: PDF_TABLE_LEFT, right: 210 - PDF_TABLE_LEFT - PDF_TABLE_WIDTH },
        theme: 'plain',
        head: paysheetPdfHead(),
        body: rows,
        showHead: 'everyPage',
        rowPageBreak: 'avoid',
        styles: { font: 'helvetica', fontSize: t.fontSize, cellPadding: { top: t.rowPadV, bottom: t.rowPadV, left: 1, right: 1 }, lineWidth: 0 },
        headStyles: { fontStyle: 'bold', cellPadding: { top: t.headPadV, bottom: t.headPadV, left: 1, right: 1 } },
        columnStyles: paysheetPdfColumnStyles()
    });
    const end = month.lastAutoTable.finalY + paysheetPdfSummaryHeight(true);
    const limit = month.internal.pageSize.getHeight() - t.bottomMargin;
    check(month.getNumberOfPages() === 1, `31-day paysheet table needs ${month.getNumberOfPages()} PDF pages, must be 1`);
    check(end <= limit, `31-day paysheet ends at ${end.toFixed(1)}mm (totals included), must be <= ${limit}mm to stay on one page`);
    check(t.fontSize >= 7.5, 'day-row font below 7.5pt is too small to read');
    // the page must really use these sizes
    for (const needle of ['fontSize: PAYSHEET_TABLE.pdf.fontSize', 'PAYSHEET_TABLE.pdf.rowPadV', 'PAYSHEET_TABLE.pdf.headPadV',
        'paysheetPdfSummaryHeight(', 'PAYSHEET_TABLE.pdf.summaryFont', 'PAYSHEET_TABLE.html.pageMargin', '${paysheetBodyCss()}', 'paysheetHeaderCss() + paysheetBodyCss()']) {
        check(src.includes(needle), `page must use ${needle}`);
    }
    check((src.match(/className="psh-table /g) || []).length === 2, 'Print Preview + print layout day tables must have class psh-table');
    check((src.match(/className="psh-summary /g) || []).length === 2, 'Print Preview + print layout totals must have class psh-summary');
    check(src.includes('class="data-table psh-table"') && src.includes('class="summary-table psh-summary"'), 'Print table/totals must have psh-table / psh-summary');
    check(!/undefined|NaN/.test(paysheetBodyCss()), 'paysheetBodyCss() has a missing size');
    globalThis.__monthEnd = end;
}

// 6. IN / OUT time format on the PDF / Print view (12h AM/PM default, or 24h)
{
    const cases = [
        ['08:10', '12h', '08:10 AM'], ['18:35:00', '12h', '06:35 PM'], ['00:30', '12h', '12:30 AM'], ['12:05', '12h', '12:05 PM'],
        ['8:10', '24h', '08:10:00'], ['18:35', '24h', '18:35:00'], ['', '24h', '00:00:00']
    ];
    for (const [input, fmt, want] of cases) {
        const got = formatPaysheetTime(input, fmt);
        check(got === want, `formatPaysheetTime('${input}', '${fmt}') = '${got}', should be '${want}'`);
    }
    check(PAYSHEET_TIME_FORMAT_DEFAULT === '12h', 'default IN / OUT format must be 12h AM/PM (Dilum 2026-12-19)');
    check(src.includes('formatPaysheetTime(r.inTime || r.in, printTimeFormat)') && src.includes('formatPaysheetTime(r.outTime || r.out, printTimeFormat)'),
        'paysheetRowCells must format IN / OUT with formatPaysheetTime(..., printTimeFormat)');
    check((src.match(/\{renderTimeFormatToggle\(\)\}/g) || []).length >= 2, '12h / 24h toggle must be in the toolbar and the Print Preview');
}

if (failures.length) {
    console.error(`Paysheet column check FAILED (${failures.length}):`);
    failures.forEach(f => console.error('  - ' + f));
    process.exit(1);
}
console.log(`Paysheet column check passed: ${PAYSHEET_COLUMNS.length} columns, headers match values, compact header ${paysheetPdfHeaderHeight(false)}mm (max ${PAYSHEET_HEADER_MAX_PDF_MM}mm), 31-day month fits one page (ends at ${globalThis.__monthEnd.toFixed(1)}mm of 297mm).`);
