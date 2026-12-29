/**
 * Pure input helpers for AmountField / DateField (DESIGN.md §4.4, UI-1).
 * Kept dependency-free so they are unit-testable in Node.
 */

/** Group an integer string the Indian way: 145000 -> "1,45,000". */
export function groupIndianDigits(integerPart: string): string {
  const digits = integerPart.replace(/^0+(?=\d)/, '');
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  let rest = digits.slice(0, -3);
  const groups: string[] = [];
  while (rest.length > 2) {
    groups.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest.length > 0) groups.unshift(rest);
  return [...groups, lastThree].join(',');
}

/**
 * Format raw amount typing for display with Indian grouping.
 * Keeps a trailing decimal point / up to 2 paise digits while typing.
 * Returns '' for empty/invalid-only input.
 */
export function formatAmountInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return '';
  const [integerRaw, ...decimalParts] = cleaned.split('.');
  const integer = integerRaw === '' ? '0' : integerRaw;
  const grouped = groupIndianDigits(integer);
  if (decimalParts.length === 0) return grouped;
  const decimals = decimalParts.join('').slice(0, 2);
  return `${grouped}.${decimals}`;
}

/** Parse a (possibly grouped) amount string to a number; NaN when not a valid amount. */
export function parseAmountInput(raw: string): number {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN;
  return Number(cleaned);
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * True only for a real calendar date in YYYY-MM-DD form.
 * Rejects regex-shaped impossibilities such as 2026-99-99 or 2026-02-30 (F1).
 */
export function isValidCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Inline error message for a date field, or null when valid. */
export function dateInputError(value: string): string | null {
  if (!value.trim()) return 'Enter a date.';
  if (!DATE_PATTERN.test(value.trim())) return 'Use the format YYYY-MM-DD.';
  if (!isValidCalendarDate(value)) return 'That is not a real calendar date.';
  return null;
}
