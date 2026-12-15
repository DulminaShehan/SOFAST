import mongoose from 'mongoose';
import Customer from '../models/Customer.js';
import CustomerLookup, { CUSTOMER_LOOKUP_TYPES } from '../models/CustomerLookup.js';

/**
 * Customer Route / Category master (the "..." buttons on Customer Details).
 * A category can be marked "Warranty Claim": registered customers whose Category is one
 * of those names are the only customers offered in the Warranty Claim form.
 *  GET    /customers/lookups/:type        list (+ how many customers use each)
 *  POST   /customers/lookups/:type        add
 *  PUT    /customers/lookups/:type/:id    edit (a rename also updates the customers using it)
 *  DELETE /customers/lookups/:type/:id    delete (only when no customer uses it)
 */

const DEFAULTS = {
  route: ['Main Route', 'Colombo Route', 'Galle Route', 'Kandy Route', 'Route 1', 'Route 2', 'Direct'],
  category: ['Regular Customer', 'Retail Customer', 'Wholesale Customer', 'Credit Customer', 'Corporate', 'VIP', 'Warranty Customer'],
};
// Category names that start out marked as Warranty Claim categories (the user can change the tick).
const WARRANTY_NAME_RX = /warrant/i;
const LABEL = { route: 'Route', category: 'Category' };

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cleanName = (v) => String(v || '').replace(/\s+/g, ' ').trim();
const keyOf = (v) => cleanName(v).toLowerCase();
const userOf = (req) => String(req.headers['x-username'] || req.user?.username || '').trim() || 'Admin';
const exactRx = (name) => new RegExp(`^\\s*${escapeRegex(cleanName(name))}\\s*$`, 'i');

const checkType = (req, res) => {
  const type = String(req.params.type || '').toLowerCase();
  if (!CUSTOMER_LOOKUP_TYPES.includes(type)) {
    res.status(400).json({ success: false, message: `Unknown list '${req.params.type}'. Use route or category.` });
    return null;
  }
  return type;
};

// Customers per name (case-insensitive) for one field
const usageByName = async (field) => {
  const rows = await Customer.aggregate([
    { $match: { [field]: { $type: 'string', $ne: '' } } },
    { $group: { _id: { $toLower: { $trim: { input: `$${field}` } } }, count: { $sum: 1 }, name: { $first: `$${field}` } } },
  ]);
  const map = {};
  rows.forEach((r) => {
    if (r._id) map[r._id] = { count: r.count, name: cleanName(r.name) };
  });
  return map;
};

// First use of a list: save the old built-in names and any names customers already use.
const seedIfEmpty = async (type) => {
  if (await CustomerLookup.exists({ type })) return;
  const usage = await usageByName(type);
  const names = [...DEFAULTS[type], ...Object.values(usage).map((u) => u.name)];
  const seen = new Set();
  const docs = [];
  names.forEach((n) => {
    const k = keyOf(n);
    if (!k || seen.has(k)) return;
    seen.add(k);
    docs.push({
      type,
      name: cleanName(n),
      nameKey: k,
      warrantyEligible: type === 'category' && WARRANTY_NAME_RX.test(n),
      createdBy: 'System',
    });
  });
  if (docs.length) {
    try {
      await CustomerLookup.insertMany(docs, { ordered: false });
    } catch (err) {
      if (err.code !== 11000 && !err.writeErrors) throw err; // another request seeded at the same time
    }
  }
};

// Category lists saved before the Warranty Claim flag existed: add the
// 'Warranty Customer' category once and mark names containing "warranty".
const upgradeCategories = async () => {
  if (await CustomerLookup.exists({ type: 'category', warrantyEligible: { $exists: true } })) return;
  const legacy = await CustomerLookup.find({ type: 'category' }, { name: 1 }).lean();
  const ops = legacy.map((d) => ({
    updateOne: { filter: { _id: d._id }, update: { $set: { warrantyEligible: WARRANTY_NAME_RX.test(d.name) } } },
  }));
  if (ops.length) await CustomerLookup.bulkWrite(ops);
  await CustomerLookup.updateOne(
    { type: 'category', nameKey: 'warranty customer' },
    { $setOnInsert: { name: 'Warranty Customer', description: '', warrantyEligible: true, createdBy: 'System' } },
    { upsert: true }
  );
};

const ensureList = async (type) => {
  await seedIfEmpty(type);
  if (type === 'category') await upgradeCategories();
};

export const getCustomerLookups = async (req, res, next) => {
  try {
    const type = checkType(req, res);
    if (!type) return;
    await ensureList(type);
    const [saved, usage] = await Promise.all([CustomerLookup.find({ type }).lean(), usageByName(type)]);
    const list = saved.map((d) => ({
      _id: d._id,
      name: d.name,
      description: d.description || '',
      customerCount: usage[d.nameKey]?.count || 0,
      warrantyEligible: type === 'category' ? Boolean(d.warrantyEligible) : undefined,
      createdBy: d.createdBy,
      updatedAt: d.updatedAt,
    }));
    // names used on customers but not in the list (e.g. typed in before this form existed)
    const savedKeys = new Set(saved.map((d) => d.nameKey));
    Object.entries(usage).forEach(([k, u]) => {
      if (!savedKeys.has(k)) {
        list.push({ _id: null, name: u.name, description: '', customerCount: u.count, notSaved: true, warrantyEligible: type === 'category' ? false : undefined });
      }
    });
    list.sort((a, b) => a.name.localeCompare(b.name));
    return res.json({ success: true, data: list });
  } catch (err) {
    next(err);
  }
};

export const createCustomerLookup = async (req, res, next) => {
  try {
    const type = checkType(req, res);
    if (!type) return;
    const name = cleanName(req.body.name);
    if (!name) return res.status(400).json({ success: false, message: `${LABEL[type]} name is required` });
    if (name.length > 60) return res.status(400).json({ success: false, message: `${LABEL[type]} name is too long (max 60 characters)` });
    await ensureList(type);
    const dup = await CustomerLookup.findOne({ type, nameKey: keyOf(name) }).lean();
    if (dup) return res.status(409).json({ success: false, message: `${LABEL[type]} '${dup.name}' already exists` });
    const doc = await CustomerLookup.create({
      type,
      name,
      nameKey: keyOf(name),
      description: cleanName(req.body.description).slice(0, 200),
      warrantyEligible: type === 'category' && req.body.warrantyEligible === true,
      createdBy: userOf(req),
    });
    return res.status(201).json({ success: true, message: `${LABEL[type]} '${name}' added`, data: doc });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'That name already exists' });
    next(err);
  }
};

export const updateCustomerLookup = async (req, res, next) => {
  try {
    const type = checkType(req, res);
    if (!type) return;
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: `${LABEL[type]} not found` });
    const doc = await CustomerLookup.findOne({ _id: req.params.id, type });
    if (!doc) return res.status(404).json({ success: false, message: `${LABEL[type]} not found` });

    const name = cleanName(req.body.name);
    if (!name) return res.status(400).json({ success: false, message: `${LABEL[type]} name is required` });
    if (name.length > 60) return res.status(400).json({ success: false, message: `${LABEL[type]} name is too long (max 60 characters)` });
    const newKey = keyOf(name);
    if (newKey !== doc.nameKey) {
      const dup = await CustomerLookup.findOne({ type, nameKey: newKey, _id: { $ne: doc._id } }).lean();
      if (dup) return res.status(409).json({ success: false, message: `${LABEL[type]} '${dup.name}' already exists` });
    }

    const oldName = doc.name;
    doc.name = name;
    doc.nameKey = newKey;
    doc.description = cleanName(req.body.description).slice(0, 200);
    if (type === 'category' && typeof req.body.warrantyEligible === 'boolean') doc.warrantyEligible = req.body.warrantyEligible;
    doc.updatedBy = userOf(req);
    await doc.save();

    // A rename carries over to the customers that use the old name.
    let customersUpdated = 0;
    if (oldName !== name) {
      const r = await Customer.updateMany({ [type]: exactRx(oldName) }, { $set: { [type]: name } });
      customersUpdated = r.modifiedCount || 0;
    }
    return res.json({
      success: true,
      message:
        `${LABEL[type]} '${name}' updated` +
        (customersUpdated ? ` (${customersUpdated} customer${customersUpdated === 1 ? '' : 's'} updated)` : ''),
      data: doc,
      customersUpdated,
      oldName,
    });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'That name already exists' });
    next(err);
  }
};

export const deleteCustomerLookup = async (req, res, next) => {
  try {
    const type = checkType(req, res);
    if (!type) return;
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: `${LABEL[type]} not found` });
    const doc = await CustomerLookup.findOne({ _id: req.params.id, type }).lean();
    if (!doc) return res.status(404).json({ success: false, message: `${LABEL[type]} not found` });
    const used = await Customer.countDocuments({ [type]: exactRx(doc.name) });
    if (used > 0) {
      return res.status(400).json({
        success: false,
        message: `${LABEL[type]} '${doc.name}' is used by ${used} customer${used === 1 ? '' : 's'} and cannot be deleted`,
      });
    }
    await CustomerLookup.deleteOne({ _id: doc._id });
    return res.json({ success: true, message: `${LABEL[type]} '${doc.name}' deleted` });
  } catch (err) {
    next(err);
  }
};

/**
 * Category names whose customers may make Warranty Claims (case-insensitive keys).
 * The customer's own Category field is the source of truth; this list only says which
 * Category values qualify.
 */
export const getWarrantyCategories = async () => {
  await ensureList('category');
  const docs = await CustomerLookup.find({ type: 'category', warrantyEligible: true }, { name: 1, nameKey: 1 }).lean();
  return docs.map((d) => ({ name: d.name, key: d.nameKey }));
};

export const categoryKey = keyOf;
