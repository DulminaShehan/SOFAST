import mongoose from 'mongoose';

const isDbConnected = () => mongoose.connection.readyState === 1;

export const DEFAULT_COMPANY_DETAILS = {
  companyName: 'SOFAST (PVT) LTD',
  addressLine1: '7E, MADDEGODA ROAD',
  addressLine2: '',
  city: 'MATHUGAMA',
  telephone1: '034-2210680',
  telephone2: '074-0295088',
  mobileNumber: '',
  email: '',
  website: '',
  businessRegNo: '',
  companyDescription: 'Dealer for David Pieris Motor Company',
  billFooter1: 'Thank you for your business!',
  billFooter2: 'Please keep this bill for future reference.',
  billFooter3: 'In case of price discrepancy, return the items & bill within 3 days for refund of difference',
};

const normalizeCompanyDoc = (doc) => {
  if (!doc || !doc.isCompanyDetailsConfigured) {
    return { ...DEFAULT_COMPANY_DETAILS, isConfigured: false };
  }
  return {
    _id: doc._id,
    companyName: String(doc.companyName || '').trim(),
    addressLine1: String(doc.addressLine1 || '').trim(),
    addressLine2: String(doc.addressLine2 || '').trim(),
    city: String(doc.city || '').trim(),
    telephone1: String(doc.telephone1 || '').trim(),
    telephone2: String(doc.telephone2 || '').trim(),
    mobileNumber: String(doc.mobileNumber || '').trim(),
    email: String(doc.email || '').trim(),
    website: String(doc.website || '').trim(),
    businessRegNo: String(doc.businessRegNo || '').trim(),
    companyDescription: String(doc.companyDescription || '').trim(),
    billFooter1: String(doc.billFooter1 || '').trim(),
    billFooter2: String(doc.billFooter2 || '').trim(),
    billFooter3: String(doc.billFooter3 || '').trim(),
    isConfigured: true,
    updatedBy: doc.updatedBy || 'admin',
    updatedAt: doc.updatedAt || null,
  };
};

/**
 * @route   GET /api/company-details
 * @desc    Retrieve the single shared Company Details record
 */
export const getCompanyDetails = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({
        success: true,
        data: { ...DEFAULT_COMPANY_DETAILS, isConfigured: false },
      });
    }
    const col = mongoose.connection.db.collection('systemconfigs');
    const doc = await col.findOne({});
    return res.status(200).json({
      success: true,
      data: normalizeCompanyDoc(doc),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST / PUT /api/company-details
 * @desc    Save or Update the single shared Company Details record (Admin only)
 */
export const saveCompanyDetails = async (req, res, next) => {
  try {
    const userRole = String(req.headers['x-user-role'] || '').toLowerCase();
    if (userRole !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only Administrators can edit Company Details.',
      });
    }

    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }

    const {
      companyName = '',
      addressLine1 = '',
      addressLine2 = '',
      city = '',
      telephone1 = '',
      telephone2 = '',
      mobileNumber = '',
      email = '',
      website = '',
      businessRegNo = '',
      companyDescription = '',
      billFooter1 = '',
      billFooter2 = '',
      billFooter3 = '',
    } = req.body;

    if (!String(companyName).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Company Name is required.',
      });
    }

    const payload = {
      companyName: String(companyName).trim(),
      addressLine1: String(addressLine1).trim(),
      addressLine2: String(addressLine2).trim(),
      city: String(city).trim(),
      telephone1: String(telephone1).trim(),
      telephone2: String(telephone2).trim(),
      mobileNumber: String(mobileNumber).trim(),
      email: String(email).trim(),
      website: String(website).trim(),
      businessRegNo: String(businessRegNo).trim(),
      companyDescription: String(companyDescription).trim(),
      billFooter1: String(billFooter1).trim(),
      billFooter2: String(billFooter2).trim(),
      billFooter3: String(billFooter3).trim(),
      isCompanyDetailsConfigured: true,
      updatedBy: req.headers['x-username'] || 'admin',
      updatedAt: new Date(),
    };

    const col = mongoose.connection.db.collection('systemconfigs');
    const existing = await col.findOne({});
    if (existing) {
      await col.updateOne({ _id: existing._id }, { $set: payload });
    } else {
      await col.insertOne({ ...payload, createdAt: new Date() });
    }

    const updatedDoc = await col.findOne({});
    return res.status(200).json({
      success: true,
      message: 'Company Details saved successfully.',
      data: normalizeCompanyDoc(updatedDoc),
    });
  } catch (error) {
    next(error);
  }
};
