/**
 * Print / PDF layout test for quotations, estimates and invoices (DocumentPrintView).
 *
 * Run from the frontend folder:   npm run test:print
 * First time only:                npm i -D playwright esbuild   and   npx playwright install chromium
 *
 * For every document shape it checks:
 *   1. no page is taller than A4 (that is what made almost blank PDF pages)
 *   2. the PDF has exactly as many pages as the document
 *   3. no page is left with a big empty gap when the next thing would have fitted there
 *   4. every item, every photo and the grand total are printed
 *   5. the PDF maker never had to shrink a page (that would mean the layout overflowed)
 * Covers: long descriptions, one huge paragraph or word with no spaces, very long terms,
 *         long customer name/address, 1-13 photos, 400 items, labor charge, no header, Sinhala
 * Set SHOT=1 to save a full-page picture of every document in node_modules/.cache/print-layout-test.
 * Options: --no-fixed (random shapes only)  --random=200 (number of random shapes, default 120)  --start=500 (first random seed)  --only=caseName
 */
import { build } from 'esbuild';
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(here, '../..');
const outDir = path.join(frontend, 'node_modules', '.cache', 'print-layout-test');
fs.mkdirSync(outDir, { recursive: true });

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const randomCount = Number(arg('random', '120'));
const only = arg('only', '');
const start = Number(arg('start', '0'));

// Replace things that need a server or login with small stubs
const stubs = [
  [/store\/authStore$/, 'stubs/authStore.js'],
  [/api\/axios$/, 'stubs/axios.js'],
  [/ui\/ConfirmDialog$/, 'stubs/Empty.jsx'],
  [/common\/DocumentEditLogModal$/, 'stubs/Empty.jsx'],
];
await build({
  entryPoints: [path.join(here, 'harness.jsx')],
  bundle: true, outfile: path.join(outDir, 'app.js'), jsx: 'automatic', logLevel: 'error',
  loader: { '.js': 'jsx' }, define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /.*/ }, (a) => {
      const hit = stubs.find(([re]) => re.test(a.path));
      return hit ? { path: path.join(here, hit[1]) } : undefined;
    });
  } }],
});
fs.writeFileSync(path.join(outDir, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const file = p === '/app.js' ? path.join(outDir, 'app.js')
    : p.startsWith('/logo') ? path.join(frontend, 'public', path.basename(p))
    : path.join(outDir, 'index.html');
  if (!fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
  res.end(fs.readFileSync(file));
}).listen(0);
const port = server.address().port;

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// The PDF maker warns when it had to shrink a page that was taller than A4: the layout should never need that
page.on('console', (m) => { if (/\[PDF\]/.test(m.text())) errors.push(m.text()); });
if (process.env.DEBUG) page.on('console', (m) => console.log('  browser:', m.text()));

const { fixedCases } = await import('./cases.js');
const runs = [];
if (!process.argv.includes('--no-fixed')) for (const name of Object.keys(fixedCases)) {
  runs.push({ name }, { name, noHeader: 1 }, { name, lang: 'si' });
}
for (let i = start; i < start + randomCount; i++) runs.push({ name: `random-${i}`, noHeader: i % 3 === 0 ? 1 : 0, lang: i % 5 === 0 ? 'si' : '' });

let failed = 0;
for (const run of runs.filter((r) => !only || r.name === only)) {
  const label = `${run.name}${run.noHeader ? ' (no header)' : ''}${run.lang ? ' (Sinhala)' : ''}`;
  errors.length = 0;
  await page.goto(`http://localhost:${port}/?case=${run.name}&noHeader=${run.noHeader || 0}&lang=${run.lang || ''}`);
  await page.waitForFunction(() => window.__root?.current?.querySelector('.print-page'));
  // wait until the page split stops changing (measuring runs after the first render)
  let prev = '';
  for (let k = 0; k < 20; k++) {
    await page.waitForTimeout(150);
    const sig = await page.evaluate(() => Array.from(window.__root.current.querySelectorAll('.print-page')).map((p) => p.offsetHeight + ':' + p.innerText.length).join('|'));
    if (sig === prev) break;
    prev = sig;
  }
  const problems = await page.evaluate(async () => {
    const PAGE_BOX = (297 * 96) / 25.4 - 48; // same A4 box as DocumentPrintView
    const out = [];
    const allPages = Array.from(window.__root.current.querySelectorAll('.print-page'));
    const pages = allPages.filter((p) => !p.classList.contains('photo-page'));
    const photoPages = allPages.filter((p) => p.classList.contains('photo-page'));
    const doc = window.__doc;
    photoPages.forEach((p, i) => { if (p.offsetHeight > PAGE_BOX + 3) out.push(`photo page ${i + 1} is taller than A4 (${p.offsetHeight}px)`); });
    const photoCount = photoPages.reduce((t, p) => t + p.querySelectorAll('img').length, 0);
    const expectedPhotos = [doc.numberPlateImage, doc.lorryBodyImage, ...(doc.photos || []), ...(doc.inspectionPhotos || [])].filter(Boolean).length;
    if (photoCount !== expectedPhotos) out.push(`${photoCount} photos printed, expected ${expectedPhotos}`);
    pages.forEach((p, i) => {
      if (p.offsetHeight > PAGE_BOX + 3) out.push(`page ${i + 1} is taller than A4 (${p.offsetHeight}px > ${Math.round(PAGE_BOX)}px)`);
      if (i === pages.length - 1) return;
      // empty space above the "Continued on next page" line
      const inner = p.firstElementChild;
      const footer = p.lastElementChild;
      const free = footer.getBoundingClientRect().top - inner.getBoundingClientRect().bottom;
      // the first thing on the next page (skip its small page header)
      const nextInner = pages[i + 1].firstElementChild;
      const firstRow = nextInner.querySelector('tbody tr');
      let need;
      if (firstRow) {
        const lines = Array.from(firstRow.querySelectorAll('[data-desc-line]')).map((l) => l.getBoundingClientRect().height);
        const rowH = firstRow.getBoundingClientRect().height;
        const disc = firstRow.nextElementSibling?.hasAttribute('data-m-disc') ? firstRow.nextElementSibling.getBoundingClientRect().height : 0;
        // a long description (4+ lines) may be split, keeping at least 2 lines per page;
        // otherwise the whole row (and its Discount line) was needed
        need = lines.length >= 4 ? rowH - lines.slice(2).reduce((a, b) => a + b, 0) : rowH + disc;
      } else {
        const block = nextInner.children[1];
        const termLine = block?.querySelector('[data-term-line]');
        // terms continue line by line; other blocks (totals, signature) move as a whole
        need = termLine ? termLine.getBoundingClientRect().height + 18 : (block?.getBoundingClientRect().height || 0);
      }
      if (free > need + 45) out.push(`page ${i + 1} has ${Math.round(free)}px empty space, but the next block needs only ${Math.round(need)}px`);
    });
    const text = pages.map((p) => p.innerText).join('\n');
    doc.items.forEach((it) => { if (!text.includes(it.productName)) out.push(`item "${it.productName}" is missing`); });
    const lastText = pages[pages.length - 1].innerText;
    if (!/GRAND TOTAL/i.test(text) && !/එකතුව/.test(text)) out.push('grand total missing');
    const signs = pages.flatMap((p) => Array.from(p.querySelectorAll('[data-sign-block]')));
    if (signs.length !== 1) out.push(`signature block printed ${signs.length} times`);
    if (signs.length === 1) {
      // Quotations, estimates and invoices (17 Dec): totals, then signature + QR, then all the terms
      const sign = signs[0];
      const totals = pages.flatMap((p) => Array.from(p.querySelectorAll('[data-totals-box]')))[0];
      if (!totals || !(totals.compareDocumentPosition(sign) & Node.DOCUMENT_POSITION_FOLLOWING)) out.push('signature is not after the totals');
      if (!sign.querySelector('svg')) out.push('QR code is not beside the signature');
      const termLines = pages.flatMap((p) => Array.from(p.querySelectorAll('[data-term-line]')));
      if (termLines.some((t) => !(sign.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING))) out.push('a terms line is above the signature');
    }
    // Discount row always in the totals box (0.00 when there is no discount)
    const tbox = pages.flatMap((p) => Array.from(p.querySelectorAll('[data-totals-box]')))[0];
    if (tbox) {
      const dr = tbox.querySelector('[data-discount-row]');
      if (!dr) out.push('discount row missing from the totals box');
      else if (!/\d/.test(dr.textContent)) out.push('discount row has no amount');
    }
    // Remarks: every wrapped line starts where the first line starts (not back at the left edge)
    pages.forEach((p) => p.querySelectorAll('[data-remarks]').forEach((r) => {
      const text = r.children[2];
      if (!text || !text.textContent.trim()) return;
      const range = document.createRange(); range.selectNodeContents(text);
      const lefts = Array.from(range.getClientRects()).filter((b) => b.width > 1).map((b) => Math.round(b.left));
      if (lefts.some((x) => Math.abs(x - lefts[0]) > 2)) out.push(`remarks lines do not line up (${lefts.join(',')})`);
      if (lefts[0] <= Math.round(r.children[1].getBoundingClientRect().right)) out.push('remarks text starts before the colon');
    }));
    // Terms start with a clear gap below the signature block
    const tb = pages.flatMap((p) => Array.from(p.querySelectorAll('[data-terms-block]')))[0];
    if (tb && signs.length === 1 && tb.getBoundingClientRect().top - signs[0].getBoundingClientRect().bottom < 10 && tb.closest('.print-page') === signs[0].closest('.print-page')) out.push('no gap between signature and terms');
    const hasWarrantyRow = /Warranty|වගකීම/.test(pages.map((p) => Array.from(p.querySelectorAll('[data-term-line]')).map((t) => t.innerText).join('\n')).join('\n'));
    const wantWarranty = doc.showWarranty !== false;
    if (hasWarrantyRow !== wantWarranty) out.push(wantWarranty ? 'Warranty row is missing' : 'Warranty row is printed although its tick box is off');
    const pdfPages = await window.__makePdf();
    if (pdfPages !== allPages.length) out.push(`PDF has ${pdfPages} pages but the document has ${pages.length}`);
    return out;
  });
  problems.push(...errors.map((e) => `browser: ${e}`));
  if (process.env.SHOT) await page.screenshot({ path: path.join(outDir, `${label.replace(/[^a-z0-9]+/gi, '_')}.png`), fullPage: true });
  if (problems.length) {
    failed++;
    console.log(`FAIL  ${label}`);
    problems.forEach((m) => console.log(`        - ${m}`));
  } else {
    console.log(`ok    ${label}`);
  }
}
await browser.close();
server.close();
console.log(failed ? `\n${failed} document shape(s) failed.` : '\nAll document shapes passed.');
process.exit(failed ? 1 : 0);
