/**
 * "Daily Sales" is the display name of the former "Walk-in Customer"
 * (ordinary sales without a registered customer).
 *
 * Stored records are not renamed: older bills keep "Walk In Customer" and the
 * system customer keeps its code and history. Show names through displayCustomerName.
 */
export const DAILY_SALES_NAME = 'Daily Sales';

const DAILY_SALES_RX = /^\s*(walk[\s-]*in(\s+customer)?|daily\s+sales?)\s*$/i;

export const isDailySalesName = (name) => DAILY_SALES_RX.test(String(name || ''));

/** Name to show: "Daily Sales" for blank / walk-in names, otherwise the name itself. */
export const displayCustomerName = (name) => {
  const s = String(name ?? '').trim();
  return !s || isDailySalesName(s) ? DAILY_SALES_NAME : s;
};

/**
 * Customer list for display: the system walk-in customer is shown as "Daily Sales".
 * Its stored name is kept in storedName so a save does not rename the record.
 */
export const withDailySalesNames = (customers) =>
  (Array.isArray(customers) ? customers : []).map((c) =>
    c && isDailySalesName(c.name) && c.name !== DAILY_SALES_NAME
      ? { ...c, name: DAILY_SALES_NAME, storedName: c.name }
      : c
  );
