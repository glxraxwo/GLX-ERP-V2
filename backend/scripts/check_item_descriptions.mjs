/**
 * READ-ONLY check: what changed product descriptions, and where edited item
 * descriptions still exist. Nothing in the database is changed.
 *
 * Run from the backend folder:   node scripts/check_item_descriptions.mjs 30
 * (30 = how many days back to look; default 30)
 * Writes the report to backend/description-check-report.txt
 */
import 'dotenv/config';
import fs from 'fs';
import mongoose from 'mongoose';

const DAYS = Number(process.argv[2]) || 30;
const since = new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000);
const out = [];
const log = (s = '') => { out.push(s); console.log(s); };
const short = (v) => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim();
    return s.length > 140 ? s.slice(0, 140) + '…' : (s || '(empty)');
};
const fmt = (d) => (d ? new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '-');

await mongoose.connect(process.env.MONGO_URI);
const db = mongoose.connection.db;
log(`Description check, last ${DAYS} days (since ${fmt(since)}). Read only, nothing changed.`);

const users = new Map((await db.collection('users').find({}, { projection: { firstName: 1, lastName: 1, email: 1 } }).toArray())
    .map((u) => [String(u._id), `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email || String(u._id)]));
const products = await db.collection('products').find({}, { projection: { name: 1, productCode: 1, description: 1, updatedAt: 1, updatedBy: 1 } }).toArray();
const prodById = new Map(products.map((p) => [String(p._id), p]));
const pname = (id) => { const p = prodById.get(String(id)); return p ? `${p.name} (${p.productCode || '-'})` : String(id); };

// 1. Every recorded change to a product description (from the audit log)
log('\n=== 1. Product description changes recorded in the audit log ===');
const audits = await db.collection('auditlogs').find({ module: 'products', action: 'update', createdAt: { $gte: since } }).sort({ createdAt: 1 }).toArray();
const history = new Map();
let n1 = 0;
for (const a of audits) {
    if (!a.changes || !Object.prototype.hasOwnProperty.call(a.changes, 'description')) continue;
    const before = a.previousData?.description ?? '';
    const after = a.changes.description ?? '';
    if (String(before).trim() === String(after).trim()) continue;
    n1++;
    const keys = Object.keys(a.changes).filter((k) => k !== 'updatedBy');
    const how = keys.length === 1 ? '"Save to Product" button (only description sent)' : `full product form (${keys.length} fields sent)`;
    log(`\n${fmt(a.createdAt)}  ${pname(a.documentId)}  by ${users.get(String(a.performedBy)) || '?'}  via ${how}`);
    log(`   BEFORE: ${short(before)}`);
    log(`   AFTER : ${short(after)}`);
    const h = history.get(String(a.documentId)) || [];
    h.push({ at: a.createdAt, before, after });
    history.set(String(a.documentId), h);
}
if (!n1) log('(none)');

// 2. Products whose description went back to an earlier text
log('\n=== 2. Products whose description was changed and later went back ===');
let n2 = 0;
for (const [id, h] of history) {
    const seen = new Set([String(h[0].before).trim()]);
    for (const step of h) {
        const a = String(step.after).trim();
        if (seen.has(a) && a !== String(step.before).trim()) {
            n2++;
            log(`\n${pname(id)}: went back to an older text on ${fmt(step.at)}`);
            log(`   Lost text  : ${short(step.before)}`);
            log(`   Went back to: ${short(step.after)}`);
        }
        seen.add(a);
    }
}
if (!n2) log('(none)');

// 3. Products changed with NO audit entry (the automatic save from the v30 update writes no audit log)
log('\n=== 3. Products updated with no audit entry (possible automatic save from a document) ===');
const audited = new Set(audits.map((a) => String(a.documentId)));
let n3 = 0;
for (const p of products) {
    if (p.updatedAt && p.updatedAt >= since && !audited.has(String(p._id))) {
        n3++;
        log(`${fmt(p.updatedAt)}  ${pname(p._id)}  by ${users.get(String(p.updatedBy)) || '?'}  now: ${short(p.description)}`);
    }
}
if (!n3) log('(none)');

// 4. Edited descriptions still stored on documents (different from the product's current text)
log('\n=== 4. Quotation / estimate / invoice lines whose description differs from the product now ===');
let n4 = 0;
const scan = async (coll, idField, numField, kind) => {
    const docs = await db.collection(coll).find({ updatedAt: { $gte: since } }, { projection: { items: 1, [numField]: 1, documentType: 1, updatedAt: 1 } }).sort({ updatedAt: -1 }).toArray();
    for (const d of docs) {
        for (const it of d.items || []) {
            const pid = it[idField];
            if (!pid) continue;
            const p = prodById.get(String(pid));
            if (!p) continue;
            if (String(it.description || '').trim() !== String(p.description || '').trim()) {
                n4++;
                log(`\n${d.documentType || kind} ${d[numField] || d._id}  (updated ${fmt(d.updatedAt)})  ${pname(pid)}`);
                log(`   On document: ${short(it.description)}`);
                log(`   Product now: ${short(p.description)}`);
            }
        }
    }
};
await scan('quotations', 'product', 'quoteNumber', 'quotation');
await scan('invoices', 'productId', 'invoiceNumber', 'invoice');
if (!n4) log('(none)');

log(`\nSummary: ${n1} description changes, ${n2} went back to older text, ${n3} changed without audit entry, ${n4} document lines differ from product.`);
fs.writeFileSync('description-check-report.txt', out.join('\n'));
console.log('\nReport saved to description-check-report.txt');
await mongoose.disconnect();
