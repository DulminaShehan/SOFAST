/**
 * SOFAST POS - Closing Stock CSV Import (snapshot reconciliation)
 *
 * Usage (from d:\SOFAST\backend):
 *   node scripts/import_closing_stock_csv.mjs [csvPath]            -> dry run (preview only)
 *   node scripts/import_closing_stock_csv.mjs [csvPath] --apply    -> write to DB
 *
 * CSV columns: SOURCE_ROW,CODE,DESCRIPTION,BIN,QUANTITY,VALUE,SEL.PRICE,COST
 * Uses MONGODB_URI, falling back to MONGODB_FALLBACK_URI (same as the app).
 * Codes are kept as strings (leading zeros preserved). Existing items are updated
 * in place (other fields untouched); unknown codes are inserted. Blank BIN never
 * overwrites an existing location.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const csvPath = args.find(a => !a.startsWith('--')) || path.resolve('..', 'SOFAST_Complete_Closing_Stock_Import.csv');

function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = [];
    } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

const num = v => { const n = parseFloat(v); if (!isFinite(n) || Math.abs(n) < 1e-9 || n < 0) return 0; return n; };
const clean = s => String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();

const rows = parseCsv(fs.readFileSync(csvPath, 'utf8'));
const header = rows.shift();
console.log('File:', csvPath, '\nHeader:', header.join(','));

const items = new Map(); const dups = []; const bad = [];
for (const r of rows) {
  const [sourceRow, code, desc, bin, qty, val, sp, cost] = r;
  const c = clean(code);
  if (!c || !clean(desc)) { bad.push(sourceRow); continue; }
  if (items.has(c)) { dups.push(c); continue; }
  // multi-line descriptions in the source repeat the same text; keep the first line
  const description = String(desc).split('\n')[0].trim();
  items.set(c, { code: c, description, bin: clean(bin), quantity: num(qty), value: num(val), sellingPrice: num(sp), cost: num(cost) });
}
let tq = 0, tv = 0; for (const it of items.values()) { tq += it.quantity; tv += it.value; }
console.log(`Rows: ${rows.length}  Valid codes: ${items.size}  Duplicates: ${dups.length} ${dups.slice(0, 10).join(' ')}  Incomplete: ${bad.length}`);
console.log(`File totals -> Qty: ${tq.toLocaleString()}  Value: Rs. ${tv.toLocaleString(undefined, { maximumFractionDigits: 2 })}`);

async function connect() {
  for (const uri of [process.env.MONGODB_URI, process.env.MONGODB_FALLBACK_URI].filter(Boolean)) {
    try { const c = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 6000 }).asPromise(); console.log('Connected:', c.host, '/', c.name); return c; }
    catch (e) { console.log('Connect failed:', e.message); }
  }
  throw new Error('No database reachable');
}

const conn = await connect();
const col = conn.db.collection('items');
const existing = new Map();
for await (const d of col.find({}, { projection: { code: 1, description: 1, location: 1, quantity: 1, sellingPrice: 1, costPrice: 1, value: 1 } }))
  existing.set(String(d.code ?? '').trim(), d);

const toInsert = [], toUpdate = [], changed = [];
for (const it of items.values()) {
  const d = existing.get(it.code);
  if (!d) { toInsert.push(it); continue; }
  toUpdate.push(it);
  const diffs = [];
  if (Math.abs((d.quantity || 0) - it.quantity) > 1e-4) diffs.push(`qty ${d.quantity}->${it.quantity}`);
  if (Math.abs((d.sellingPrice || 0) - it.sellingPrice) > 1e-2) diffs.push(`price ${d.sellingPrice}->${it.sellingPrice}`);
  if (Math.abs((d.costPrice || 0) - it.cost) > 1e-2) diffs.push(`cost ${d.costPrice}->${it.cost}`);
  if (it.bin && String(d.location || '').trim() !== it.bin) diffs.push(`bin ${d.location}->${it.bin}`);
  if (diffs.length) changed.push(`${it.code}: ${diffs.join(', ')}`);
}
const notInFile = [...existing.keys()].filter(k => k && !items.has(k));
console.log(`\nDB items: ${existing.size}  Matched: ${toUpdate.length}  New: ${toInsert.length}  Items with changes: ${changed.length}  DB items not in file: ${notInFile.length}`);
changed.slice(0, 15).forEach(s => console.log('  ~', s));
toInsert.slice(0, 15).forEach(s => console.log('  +', s.code, s.description));
if (notInFile.length) console.log('  Not in file (left untouched):', notInFile.slice(0, 20).join(', '));

if (!APPLY) { console.log('\nDRY RUN - nothing written. Re-run with --apply to import.'); await conn.close(); process.exit(0); }

const batchId = `CSV_${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}`;
const now = new Date();
const ops = [];
for (const it of toUpdate) {
  const set = {
    description: it.description, quantity: it.quantity, stockInHand: it.quantity,
    sellingPrice: it.sellingPrice, finalSellingPrice: it.sellingPrice, discountedPrice: it.sellingPrice,
    costPrice: it.cost, averageCost: it.cost, lastGrnPrice: it.cost, value: it.value,
    lastImportBatch: batchId, lastImportDate: now,
  };
  if (it.bin) { set.location = it.bin; set.rackBin = it.bin; }
  ops.push({ updateOne: { filter: { code: it.code }, update: { $set: set } } });
}
let barcodeSeq = 0;
for await (const d of col.find({ barcode: /^200\d{9}$/ }, { projection: { barcode: 1 } })) barcodeSeq = Math.max(barcodeSeq, parseInt(d.barcode.slice(3), 10));
for (const it of toInsert) ops.push({ insertOne: { document: {
  code: it.code, description: it.description, location: it.bin || 'Main Store', rackBin: it.bin || '',
  type: 'Item', status: 'A', quantity: it.quantity, stockInHand: it.quantity, damagedStock: 0,
  sellingPrice: it.sellingPrice, finalSellingPrice: it.sellingPrice, discountedPrice: it.sellingPrice,
  costPrice: it.cost, averageCost: it.cost, lastGrnPrice: it.cost, value: it.value,
  barcode: (it.autoBarcode = `200${String(++barcodeSeq).padStart(9, '0')}`), barCode: it.autoBarcode, reorderLevel: 0, reorderQty: 0, maxStockLevel: 0, isBulkItem: false,
  importBatch: batchId, migrationDate: now, createdAt: now, updatedAt: now,
} } });

let matched = 0, modified = 0, inserted = 0;
for (let i = 0; i < ops.length; i += 500) {
  const r = await col.bulkWrite(ops.slice(i, i + 500), { ordered: false });
  matched += r.matchedCount; modified += r.modifiedCount; inserted += r.insertedCount;
  console.log(`Batch ${i / 500 + 1}: matched ${r.matchedCount}, modified ${r.modifiedCount}, inserted ${r.insertedCount}`);
}

// verify
let bad2 = 0, vq = 0, vv = 0;
const codes = [...items.keys()];
for await (const d of col.find({ code: { $in: codes } }, { projection: { code: 1, quantity: 1, value: 1, sellingPrice: 1, costPrice: 1 } })) {
  const it = items.get(d.code); vq += d.quantity || 0; vv += d.value || 0;
  if (Math.abs(d.quantity - it.quantity) > 1e-4 || Math.abs(d.sellingPrice - it.sellingPrice) > 1e-2 || Math.abs(d.costPrice - it.cost) > 1e-2) bad2++;
}
console.log(`\nDone (batch ${batchId}): matched ${matched}, modified ${modified}, inserted ${inserted}`);
console.log(`Verify: mismatches ${bad2}; DB qty ${vq.toLocaleString()} (file ${tq.toLocaleString()}); DB value Rs. ${vv.toLocaleString(undefined, { maximumFractionDigits: 2 })}`);
await conn.close();
process.exit(bad2 ? 1 : 0);
