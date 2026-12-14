/**
 * SOFAST POS — MOTHERLAND Secret Barcode Encoding & Decoding Utility
 *
 * Mapping:
 * 1 -> M, 2 -> O, 3 -> T, 4 -> H, 5 -> E,
 * 6 -> R, 7 -> L, 8 -> A, 9 -> N, 0 -> D
 */

const DIGIT_TO_MOTHERLAND = {
  '1': 'M',
  '2': 'O',
  '3': 'T',
  '4': 'H',
  '5': 'E',
  '6': 'R',
  '7': 'L',
  '8': 'A',
  '9': 'N',
  '0': 'D',
};

const MOTHERLAND_TO_DIGIT = {
  M: '1',
  O: '2',
  T: '3',
  H: '4',
  E: '5',
  R: '6',
  L: '7',
  A: '8',
  N: '9',
  D: '0',
};

/**
 * Encode any numeric or alphanumeric string using the MOTHERLAND mapping.
 * Digits 0-9 are replaced with MOTHERLAND letters; decimal points and letters remain intact.
 */
export function encodeMotherland(value) {
  if (value === null || value === undefined) return '';
  const str = String(value).trim();
  if (!str) return '';
  return str.replace(/[0-9]/g, (ch) => DIGIT_TO_MOTHERLAND[ch] ?? ch);
}

/**
 * Format a numeric value (price or discount) preserving meaningful decimals,
 * then encode digits into MOTHERLAND letters.
 * Examples:
 * - 300 -> "TDD"
 * - 90 -> "ND"
 * - 1250 -> "MOED"
 * - 791.99 -> "LNM.NN"
 * - 12.5 -> "MO.E"
 */
export function encodeMotherlandNumber(numValue) {
  const n = Number(numValue);
  if (!Number.isFinite(n)) return 'D';
  const rounded = Math.round(n * 100) / 100;
  const formatted = Number.isInteger(rounded) ? String(rounded) : String(rounded);
  return encodeMotherland(formatted);
}

/**
 * Decode a MOTHERLAND-encoded numeric string back into normal digits.
 */
export function decodeMotherland(encoded) {
  if (encoded === null || encoded === undefined) return '';
  return String(encoded)
    .trim()
    .toUpperCase()
    .replace(/[MOTHERLAND]/g, (ch) => MOTHERLAND_TO_DIGIT[ch] ?? ch);
}
