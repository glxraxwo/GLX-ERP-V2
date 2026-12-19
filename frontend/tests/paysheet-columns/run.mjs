// Regression check: paysheet headers must line up with their values (Download PDF, Print, Print Preview).
// Run from the frontend folder:  npm run test:paysheet
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
    PAYSHEET_COLUMNS, validatePaysheetColumns, paysheetPdfHead, paysheetPdfColumnStyles,
    paysheetCellsInOrder, PDF_TABLE_LEFT, PDF_TABLE_WIDTH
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

if (failures.length) {
    console.error(`Paysheet column check FAILED (${failures.length}):`);
    failures.forEach(f => console.error('  - ' + f));
    process.exit(1);
}
console.log(`Paysheet column check passed: ${PAYSHEET_COLUMNS.length} columns, headers match values in PDF, Print and Print Preview.`);
