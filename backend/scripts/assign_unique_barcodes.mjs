/**
 * Give every item its own barcode, different from its item code.
 *
 * Items whose barcode is empty or equal to the item code get the next auto
 * barcode (200 + 9 digits, Code 128). Items that already have a different
 * barcode (auto or a real manufacturer barcode) are left as they are.
 * Old values are saved to scripts/backups/ first.
 *
 *   node scripts/assign_unique_barcodes.mjs           -> dry run
 *   node scripts/assign_unique_barcodes.mjs --apply   -> write
 *   node scripts/assign_unique_barcodes.mjs --restore <backup.json>
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const RESTORE = args.includes('--restore') ? args[args.indexOf('--restore') + 1] : null;

let conn;
for (const uri of [process.env.MONGODB_URI, process.env.MONGODB_FALLBACK_URI].filter(Boolean)) {
  try { conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 6000 }).asPromise(); break; }
  catch (e) { console.log('Connect failed:', e.message); }
}
if (!conn) throw new Error('No database reachable');
console.log('Connected:', conn.host, '/', conn.name);
const col = conn.db.collection('items');

if (RESTORE) {
  const backup = JSON.parse(fs.readFileSync(RESTORE, 'utf8'));
  const ops = backup.map(b => ({ updateOne: { filter: { _id: new mongoose.Types.ObjectId(b._id) }, update: { $set: { barcode: b.barcode, barCode: b.barCode } } } }));
  for (let i = 0; i < ops.length; i += 500) await col.bulkWrite(ops.slice(i, i + 500), { ordered: false });
  console.log(`Restored ${ops.length} barcodes from ${RESTORE}`);
  process.exit(0);
}

const all = await col.find({}, { projection: { code: 1, barcode: 1, barCode: 1 } }).sort({ code: 1 }).toArray();
let seq = 0;
for (const d of all) {
  for (const bc of [d.barcode, d.barCode]) {
    const m = String(bc || '').match(/^200(\d{9})$/);
    if (m) seq = Math.max(seq, parseInt(m[1], 10));
  }
}
const used = new Set(all.flatMap(d => [d.barcode, d.barCode]).filter(Boolean).map(String));

const targets = all.filter(d => {
  const bc = String(d.barcode || d.barCode || '').trim();
  return !bc || bc === String(d.code || '').trim();
});
console.log(`Items: ${all.length}  Need new barcode: ${targets.length}  Highest existing auto seq: ${seq}`);

const plan = targets.map(d => {
  let bc;
  do { bc = `200${String(++seq).padStart(9, '0')}`; } while (used.has(bc));
  used.add(bc);
  return { d, bc };
});
plan.slice(0, 5).forEach(p => console.log(`  ${p.d.code}: ${p.d.barcode} -> ${p.bc}`));
if (plan.length > 5) console.log(`  ... last: ${plan.at(-1).d.code} -> ${plan.at(-1).bc}`);

if (!APPLY) { console.log('\nDRY RUN - nothing written. Re-run with --apply.'); process.exit(0); }

const dir = path.resolve('scripts', 'backups');
fs.mkdirSync(dir, { recursive: true });
const backupFile = path.join(dir, `barcodes_before_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(backupFile, JSON.stringify(targets.map(d => ({ _id: String(d._id), code: d.code, barcode: d.barcode ?? '', barCode: d.barCode ?? '' }))));
console.log('Backup saved:', backupFile);

const ops = plan.map(p => ({ updateOne: { filter: { _id: p.d._id }, update: { $set: { barcode: p.bc, barCode: p.bc } } } }));
let modified = 0;
for (let i = 0; i < ops.length; i += 500) modified += (await col.bulkWrite(ops.slice(i, i + 500), { ordered: false })).modifiedCount;

const sameAsCode = await col.countDocuments({ $expr: { $eq: ['$barcode', '$code'] } });
const dups = await col.aggregate([{ $match: { barcode: { $nin: ['', null] } } }, { $group: { _id: '$barcode', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]).toArray();
console.log(`Updated: ${modified}  Barcode still equal to code: ${sameAsCode}  Duplicate barcodes: ${dups.length}`);
process.exit(0);
