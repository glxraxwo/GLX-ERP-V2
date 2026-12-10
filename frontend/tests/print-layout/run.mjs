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
 *   4. every item and the grand total are printed, and the totals come last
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
    const pages = Array.from(window.__root.current.querySelectorAll('.print-page:not(.photo-page)'));
    const doc = window.__doc;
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
        need = nextInner.children[1]?.getBoundingClientRect().height || 0;
      }
      if (free > need + 45) out.push(`page ${i + 1} has ${Math.round(free)}px empty space, but the next block needs only ${Math.round(need)}px`);
    });
    const text = pages.map((p) => p.innerText).join('\n');
    doc.items.forEach((it) => { if (!text.includes(it.productName)) out.push(`item "${it.productName}" is missing`); });
    const lastText = pages[pages.length - 1].innerText;
    if (!/GRAND TOTAL/i.test(text) && !/එකතුව/.test(text)) out.push('grand total missing');
    if (pages.slice(0, -1).some((p) => p.querySelector('[style*="flex-end"] img, svg') && /Authorized|බලයලත්/.test(p.innerText) && !/Continued|අඛණ්ඩව/.test(lastText))) out.push('signature is not on the last page');
    const pdfPages = await window.__makePdf();
    if (pdfPages !== pages.length + document.querySelectorAll('.photo-page').length) out.push(`PDF has ${pdfPages} pages but the document has ${pages.length}`);
    return out;
  });
  problems.push(...errors.map((e) => `page error: ${e}`));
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
