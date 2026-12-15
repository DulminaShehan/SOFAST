/**
 * "Daily Sales" is the display name of the former "Walk-in Customer"
 * (ordinary sales without a registered customer).
 *
 * Stored records are NOT renamed: older invoices/returns keep "Walk In Customer",
 * and the system customer (e.g. CUS-0001) keeps its id, code and history.
 * Use these helpers wherever a customer name is shown or defaulted.
 */
export const DAILY_SALES_NAME = 'Daily Sales';

const DAILY_SALES_RX = /^\s*(walk[\s-]*in(\s+customer)?|daily\s+sales?)\s*$/i;

export const isDailySalesName = (name) => DAILY_SALES_RX.test(String(name || ''));

/** Name to show: the Daily Sales label for blank / walk-in names, otherwise the name itself. */
export const displayCustomerName = (name) => {
  const s = String(name || '').trim();
  return !s || isDailySalesName(s) ? DAILY_SALES_NAME : s;
};
