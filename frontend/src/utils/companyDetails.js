import api from '../services/api';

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

export function getCachedCompanyDetails() {
  try {
    const raw = localStorage.getItem('sofast_company_details');
    if (raw) {
      return { ...DEFAULT_COMPANY_DETAILS, ...JSON.parse(raw) };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_COMPANY_DETAILS };
}

export function setCachedCompanyDetails(details) {
  try {
    localStorage.setItem('sofast_company_details', JSON.stringify(details));
    window.dispatchEvent(new CustomEvent('sofast:company-details-updated', { detail: details }));
  } catch {
    // ignore
  }
}

export async function fetchCompanyDetails() {
  try {
    const res = await api.get('/company-details');
    if (res.data?.success && res.data?.data) {
      setCachedCompanyDetails(res.data.data);
      return res.data.data;
    }
  } catch {
    // fallback to cache
  }
  return getCachedCompanyDetails();
}

export function formatCompanyAddress(c) {
  return [c?.addressLine1, c?.addressLine2, c?.city]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(', ');
}

export function formatCompanyPhones(c) {
  return [c?.telephone1, c?.telephone2]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(', ');
}

export function getBillFooterLines(c) {
  return [c?.billFooter1, c?.billFooter2, c?.billFooter3]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
}
