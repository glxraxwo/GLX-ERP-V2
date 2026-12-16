/**
 * Put customers' edited item descriptions back onto the original products.
 *
 * For every product, finds the most recent quotation / estimate / invoice line
 * (saved since --since) whose description differs from the product's current
 * description, and proposes that text as the product description.
 *
 * SAFE BY DEFAULT: without --apply it only prints the list and writes nothing.
 *
 *   node scripts/restore_item_descriptions.mjs                      (preview, since 2026-12-10)
 *   node scripts/restore_item_descriptions.mjs --since=2026-12-01    (preview, other start date)
 *   node scripts/restore_item_descriptions.mjs --only=P-ALU-26349-01,P-ALU-1  (limit to product codes)
 *   node scripts/restore_item_descriptions.mjs --apply               (write the previewed list)
 *   node scripts/restore_item_descriptions.mjs --undo=description-restore-backup-XXXX.json
 *
 * --apply saves a backup file with every product's previous description first,
 * so --undo can put everything back exactly.
 * Only the "description" field of products is changed. Documents are never changed.
 */
import 'dotenv/config';
import fs from 'fs';
import mongoose from 'mongoose';

const arg = (name) => {
    const a = process.argv.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
    if (!a) return undefined;
    return a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
};
const APPLY = Boolean(arg('apply'));
const UNDO = arg('undo');
const since = new Date(arg('since') || '2026-12-10');
const only = arg('only') ? String(arg('only')).split(',').map((s) => s.trim()).filter(Boolean) : null;
const MAX = 2000; // Product.description maxlength
const short = (v) => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim();
    return s.length > 160 ? s.slice(0, 160) + '…' : (s || '(empty)');
};

await mongoose.connect(process.env.MONGO_URI);
const products = mongoose.connection.db.collection('products');
const out = [];
const log = (s = '') => { out.push(s); console.log(s); };

if (UNDO) {
    const backup = JSON.parse(fs.readFileSync(UNDO, 'utf8'));
    for (const b of backup) {
        await products.updateOne({ _id: new mongoose.Types.ObjectId(b.productId) }, { $set: { description: b.previousDescription, updatedAt: new Date() } });
        log(`Undone: ${b.name} (${b.productCode || '-'})`);
    }
    log(`\n${backup.length} products put back from ${UNDO}.`);
    await mongoose.disconnect();
    process.exit(0);
}

const all = await products.find({ deletedAt: null }, { projection: { name: 1, productCode: 1, description: 1 } }).toArray();
const byId = new Map(all.map((p) => [String(p._id), p]));

// Latest edited line per product (newest document wins).
const latest = new Map();
const consider = (pid, text, when, docLabel) => {
    if (!pid) return;
    const p = byId.get(String(pid));
    if (!p) return;
    if (only && !only.includes(p.productCode)) return;
    const t = String(text ?? '').trim();
    if (!t) return; // never blank out a product
    const cur = latest.get(String(pid));
    if (!cur || when > cur.when) latest.set(String(pid), { text: t, when, docLabel });
};
const db = mongoose.connection.db;
for (const q of await db.collection('quotations').find({ updatedAt: { $gte: since } }, { projection: { items: 1, quoteNumber: 1, documentType: 1, updatedAt: 1, createdAt: 1 } }).toArray()) {
    for (const it of q.items || []) consider(it.product, it.description, q.updatedAt || q.createdAt, `${q.documentType || 'quotation'} ${q.quoteNumber || q._id}`);
}
for (const inv of await db.collection('invoices').find({ updatedAt: { $gte: since } }, { projection: { items: 1, invoiceNumber: 1, updatedAt: 1, createdAt: 1 } }).toArray()) {
    for (const it of inv.items || []) consider(it.productId, it.description, inv.updatedAt || inv.createdAt, `invoice ${inv.invoiceNumber || inv._id}`);
}

const plan = [];
for (const [pid, l] of latest) {
    const p = byId.get(pid);
    if (String(p.description || '').trim() === l.text) continue; // already matches
    plan.push({ productId: pid, name: p.name, productCode: p.productCode, previousDescription: p.description ?? '', newDescription: l.text.slice(0, MAX), from: l.docLabel, when: l.when });
}

log(`${APPLY ? 'APPLYING' : 'PREVIEW ONLY (nothing written)'}: documents saved since ${since.toISOString().slice(0, 10)}${only ? `, only ${only.join(', ')}` : ''}`);
for (const r of plan) {
    log(`\n${r.name} (${r.productCode || '-'})  from ${r.from}, ${new Date(r.when).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
    log(`   Product now : ${short(r.previousDescription)}`);
    log(`   Will become : ${short(r.newDescription)}`);
}
log(`\n${plan.length} product(s) ${APPLY ? 'to update' : 'would be updated'}.`);

if (APPLY && plan.length) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFile = `description-restore-backup-${stamp}.json`;
    fs.writeFileSync(backupFile, JSON.stringify(plan, null, 2));
    log(`Backup of previous descriptions saved to ${backupFile} (use --undo=${backupFile} to reverse).`);
    for (const r of plan) {
        await products.updateOne({ _id: new mongoose.Types.ObjectId(r.productId) }, { $set: { description: r.newDescription, updatedAt: new Date() } });
    }
    log(`Done: ${plan.length} product description(s) restored.`);
}
fs.writeFileSync(APPLY ? 'description-restore-applied.txt' : 'description-restore-preview.txt', out.join('\n'));
await mongoose.disconnect();
