/**
 * One name per payment method, so settlements and reports add up the same way:
 * Cash, Card, Cheque, Online Transfer, Credit Note, Other.
 * ('Bank' / 'Bank Transfer' / 'Online' are counted as 'Online Transfer'.)
 */
export const PAY_METHODS = ['Cash', 'Card', 'Cheque', 'Online Transfer', 'Credit Note', 'Other'];

export const normalizePayMethod = (m) => {
  const s = String(m || '').trim().toLowerCase();
  if (!s || s === 'cash') return 'Cash';
  if (s.includes('cheque') || s.includes('check')) return 'Cheque';
  if (s.includes('card') || s.includes('visa') || s.includes('master')) return 'Card';
  if (s.includes('credit note') || s === 'cn') return 'Credit Note';
  if (s.includes('online') || s.includes('transfer') || s.includes('bank')) return 'Online Transfer';
  return 'Other';
};
