import dotenv from 'dotenv'; import mongoose from 'mongoose';
dotenv.config();
await mongoose.connect(process.env.MONGO_URI);
const db = mongoose.connection.db;
const rx = /dil/i;
const custs = await db.collection('customers').find({ $or:[{name:rx},{displayName:rx},{companyName:rx},{'contacts.name':rx}] }).project({name:1,displayName:1,companyName:1,customerCode:1,code:1,deletedAt:1}).toArray();
console.log('CUSTOMERS', JSON.stringify(custs));
const ids = custs.map(c=>c._id);
const nm = /dilum\s*v\.?\s*d/i;
const q = await db.collection('quotations').find({$or:[{customerId:{$in:ids}},{customerName:rx}]}).project({quotationNumber:1,documentType:1,customerId:1,customerName:1,grandTotal:1,total:1,deletedAt:1,status:1,convertedInvoiceId:1}).toArray();
console.log('QUOTATIONS', JSON.stringify(q));
const inv = await db.collection('invoices').find({$or:[{customerId:{$in:ids}},{'customerSnapshot.name':rx}]}).project({invoiceNumber:1,invoiceType:1,type:1,customerId:1,'customerSnapshot.name':1,grandTotal:1,deletedAt:1,status:1,sourceDocumentType:1,sourceDocumentId:1}).toArray();
console.log('INVOICES', JSON.stringify(inv));
const docIds = [...q.map(x=>x._id), ...inv.map(x=>x._id)];
const pay = await db.collection('payments').find({$or:[{customerId:{$in:ids}},{'allocations.documentId':{$in:docIds}},{'customerSnapshot.name':rx}]}).toArray();
console.log('PAYMENTS', JSON.stringify(pay.map(p=>({_id:p._id,n:p.paymentNumber,amt:p.amount,status:p.status,cust:p.customerId,allocs:(p.allocations||[]).map(a=>[a.documentType,a.documentNumber,a.amount])}))));
// other collections referencing these docs
const cols = await db.listCollections().toArray();
for (const c of cols) {
  if (['quotations','invoices','payments'].includes(c.name)) continue;
  const all = [...docIds, ...ids];
  if (!all.length) break;
  // brute scan small collections for any field equal to ids
  const cnt = await db.collection(c.name).estimatedDocumentCount();
  if (cnt > 50000) { console.log('SKIP big', c.name, cnt); continue; }
  const docs = await db.collection(c.name).find({}).toArray();
  const set = new Set(all.map(String));
  const hits = docs.filter(d => { let s = JSON.stringify(d); for (const x of set) if (s.includes(x)) return true; return false; });
  if (hits.length) console.log('REF', c.name, hits.length, JSON.stringify(hits.slice(0,10).map(h=>({_id:h._id, num:h.paymentNumber||h.invoiceNumber||h.orderNumber||h.number||h.action||h.title}))));
}
await mongoose.disconnect();
