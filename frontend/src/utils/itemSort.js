/**
 * Custom Line-Item Sorting Utility for SOFAST POS Bill Printing
 *
 * Line items are sorted in ascending alphabetical order (A to Z) based on the item/product name.
 * Items starting with 'A' appear at the top, followed by 'B', 'C', etc.
 *
 * Strict Priority Order for Print Output:
 * 1. Priority 1 (A–Z): Items starting with alphabetic characters 'A' through 'Z'
 *    (strictly excluding 'SF' prefix), sorted ascending (A to Z).
 * 2. Priority 2 (0–9): Items starting with numeric digits '0' through '9',
 *    sorted ascending (0 to 9).
 * 3. Priority 3 ('SF' Prefix): Any items starting with 'SF' (case-insensitive, e.g. SF, sf, Sf)
 *    must be isolated and appended at the bottom of the bill's item list, sorted ascending.
 * 4. Priority 4: Symbols / Other non-alphanumeric.
 * 5. Priority 5: Labour / Services / Non-material charges placed at the very end.
 *
 * Applies exclusively to print preview and physical print layout without altering
 * chronological database or scan order.
 */

export function cleanSortString(str) {
  const trimmed = String(str || '').trim();
  // Strip leading non-alphanumeric characters so quotes/symbols don't skew alphabetical sort
  const cleaned = trimmed.replace(/^[^a-zA-Z0-9]+/, '').trim();
  return cleaned || trimmed;
}

/**
 * Determine item priority based on sorting key:
 * Priority 1: A-Z (excluding SF)
 * Priority 2: 0-9
 * Priority 3: SF prefix (isolated at bottom)
 * Priority 4: Other / Symbols
 * Priority 5: Labour / Services
 */
export function getItemPriority(sortKey, item = null) {
  if (item && (item.jobType === 'Labour' || item.type === 'Labour' || Boolean(item.isService))) {
    return 4;
  }

  const cleaned = cleanSortString(sortKey);
  if (!cleaned) return 3;

  const firstChar = cleaned.charAt(0);

  // Priority 1: Numeric codes first (0-9)
  if (/[0-9]/.test(firstChar)) {
    return 1;
  }

  // Priority 2: Alphabetic codes next (A-Z)
  if (/[a-zA-Z]/.test(firstChar)) {
    return 2;
  }

  return 3;
}

/**
 * Extract primary sorting string for an item (Item Code first, falling back to Description)
 */
export function getItemSortString(item) {
  if (!item) return '';
  const isLabour = item.jobType === 'Labour' || item.type === 'Labour' || Boolean(item.isService);
  if (isLabour) {
    return (item.description || 'Delivery Charge').trim();
  }
  const code = (item.code || item.itemCode || '').trim();
  const desc = (item.description || item.name || item.itemName || '').trim();
  return code || desc || '';
}

/**
 * Natural alphanumeric comparator for strings within the same priority bucket
 */
export function compareStringsNatural(strA, strB) {
  const sA = cleanSortString(strA);
  const sB = cleanSortString(strB);

  if (!sA && !sB) return 0;
  if (!sA) return 1;
  if (!sB) return -1;

  return sA.localeCompare(sB, undefined, { sensitivity: 'base', numeric: true });
}

/**
 * Main comparator for sorting bill print line items by Item Code:
 * Ascending natural alphanumeric order: 0-9 first -> A-Z next -> Labour/Services at end
 */
export function compareBillPrintItems(itemA, itemB) {
  const isLabourA = itemA && (itemA.jobType === 'Labour' || itemA.type === 'Labour' || Boolean(itemA.isService));
  const isLabourB = itemB && (itemB.jobType === 'Labour' || itemB.type === 'Labour' || Boolean(itemB.isService));
  if (isLabourA !== isLabourB) {
    return isLabourA ? 1 : -1;
  }

  const codeA = String(itemA?.code || itemA?.itemCode || '').trim();
  const codeB = String(itemB?.code || itemB?.itemCode || '').trim();
  const keyA = codeA || getItemSortString(itemA);
  const keyB = codeB || getItemSortString(itemB);

  const prioA = getItemPriority(keyA, itemA);
  const prioB = getItemPriority(keyB, itemB);

  if (prioA !== prioB) {
    return prioA - prioB;
  }

  const cmp = compareStringsNatural(keyA, keyB);
  if (cmp !== 0) return cmp;

  const descA = String(itemA?.description || itemA?.name || '').trim();
  const descB = String(itemB?.description || itemB?.name || '').trim();
  return compareStringsNatural(descA, descB);
}

export default compareBillPrintItems;
