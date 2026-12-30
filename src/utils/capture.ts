import type { Category, SplitLine, Transaction, TransactionType } from '../types/domain';
import { normalizeTags } from './ledger';

/**
 * Capture assist + CSV import (#17). Everything here is pure and on-device:
 * the user pastes a bank/UPI message or picks a CSV file themselves.
 * Khazanix never reads the SMS inbox and nothing leaves the device.
 */

export interface CategoryRule {
  /** Lowercase substring matched against a description/title. */
  match: string;
  category_id: string;
  /** Workspace the rule was learned in (#35); absent = legacy/default. */
  workspace_id?: string;
}

export interface ParsedBankMessage {
  type: TransactionType;
  amount: number;
  title: string;
  occurred_at: string | null; // YYYY-MM-DD when the message carries a date
  account_last4: string | null;
  reference: string | null;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function isoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const fullYear = year < 100 ? 2000 + year : year;
  const date = new Date(Date.UTC(fullYear, month - 1, day));
  if (
    date.getUTCFullYear() !== fullYear ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${fullYear}-${mm}-${dd}`;
}

/** Parse the date shapes Indian banks/apps emit; null when unrecognised. */
export function parseImportDate(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = text.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/);
  if (m) return isoDate(Number(m[3]), Number(m[2]), Number(m[1]));
  m = text.match(/^(\d{1,2})[ \-]([A-Za-z]{3,9})[ \-](\d{2,4})/);
  if (m) {
    const month = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (month) return isoDate(Number(m[3]), month, Number(m[1]));
  }
  m = text.match(/^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})/);
  if (m) {
    const month = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (month) return isoDate(Number(m[3]), month, Number(m[2]));
  }
  return null;
}

/** Parse "₹1,45,000.50", "Rs. 500", "(250.00)", "1,000 Dr" etc. */
export function parseImportAmount(raw: string): number | null {
  let text = raw.trim();
  if (!text) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(text)) sign = -1;
  if (/\bdr\.?$/i.test(text)) sign = -1;
  if (/\bcr\.?$/i.test(text)) sign = 1;
  text = text
    .replace(/[₹$€£]/g, '')
    .replace(/\b(?:rs\.?|inr)\b/gi, '')
    .replace(/\b(?:dr|cr)\.?$/i, '')
    .replace(/[(),]/g, '')
    .trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  if (value < 0) return value;
  return sign * value;
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/^[\s:.\-]+|[\s:.\-]+$/g, '')
    .slice(0, 80)
    .trim();
}

function extractMerchant(text: string, type: TransactionType): string {
  if (type === 'income' && /\bsalary\b/i.test(text)) return 'Salary';
  const patterns: RegExp[] = [
    /\bto\s+VPA\s+([A-Za-z0-9._\-]+@[A-Za-z]+)/i,
    /\bVPA\s+([A-Za-z0-9._\-]+@[A-Za-z]+)/i,
    /\bUPI[-/]([A-Za-z0-9 .&'_-]{2,40}?)(?:[-/]|\bRef\b|\bon\b|$)/i,
    /\bat\s+([A-Za-z0-9 .&'_-]{2,40}?)\s+on\s+\d/i,
    /\btowards\s+([A-Za-z0-9 .&'_-]{2,40}?)(?:\.|\bRef\b|\bon\b|$)/i,
    type === 'expense'
      ? /\bto\s+([A-Za-z][A-Za-z0-9 .&'_-]{1,40}?)(?:\s+via\b|\s+on\b|\.|\bRef\b|$)/i
      : /\bfrom\s+([A-Za-z][A-Za-z0-9 .&'_-]{1,40}?)(?:\s+via\b|\s+on\b|\.|\bRef\b|$)/i,
    /\bInfo[:\-]\s*([A-Za-z0-9 .&'/_-]{2,60}?)(?:\.|$)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      const title = cleanTitle(match[1].replace(/@[A-Za-z]+$/, '').replace(/[._-]+/g, ' '));
      if (title.length >= 2 && !/^(your|the|a\/c|account|upi)$/i.test(title)) return title;
    }
  }
  if (/salary/i.test(text)) return 'Salary';
  if (/upi/i.test(text)) return type === 'expense' ? 'UPI payment' : 'UPI received';
  if (/card/i.test(text)) return 'Card payment';
  return type === 'expense' ? 'Bank payment' : 'Bank credit';
}

/**
 * Parse one pasted bank/UPI/card message. Returns null for OTP, failed,
 * declined, balance-only and unrecognised messages so the caller falls
 * back to manual Quick Add.
 */
export function parseBankMessage(raw: string): ParsedBankMessage | null {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text.length < 12) return null;
  if (/\botp\b|one[- ]time password|do not share|never share/i.test(text)) return null;
  if (/\b(failed|declined|unsuccessful|rejected|not processed)\b/i.test(text)) return null;

  const expenseVerb = /\b(debited|spent|paid|sent|purchase|withdrawn|charged)\b/i.test(text);
  const incomeVerb = /\b(credited|received|deposited|refund(?:ed)?)\b/i.test(text);
  if (!expenseVerb && !incomeVerb) return null;
  // "debited from your a/c ... credited to merchant" is money out.
  const type: TransactionType = expenseVerb ? 'expense' : 'income';

  // Amount nearest the money verb wins over the trailing balance figure.
  const amountPattern = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/gi;
  const amounts: { value: number; index: number }[] = [];
  let match: RegExpExecArray | null;
  while ((match = amountPattern.exec(text)) !== null) {
    const value = Number(match[1].replace(/,/g, ''));
    if (Number.isFinite(value) && value > 0) amounts.push({ value, index: match.index });
  }
  if (amounts.length === 0) return null;
  const verbIndex = text.search(
    type === 'expense'
      ? /\b(debited|spent|paid|sent|purchase|withdrawn|charged)\b/i
      : /\b(credited|received|deposited|refund(?:ed)?)\b/i
  );
  const balanceIndex = text.search(/\b(?:avl\.?\s*)?bal(?:ance)?\b/i);
  const candidates = amounts.filter((a) => balanceIndex < 0 || a.index < balanceIndex || amounts.length === 1);
  const chosen = (candidates.length > 0 ? candidates : amounts).sort(
    (a, b) => Math.abs(a.index - verbIndex) - Math.abs(b.index - verbIndex)
  )[0];

  const last4 =
    text.match(/(?:a\/c|acct?|account|card)[^0-9]{0,16}(?:x+|\*+)?\s*(\d{4})\b/i)?.[1] ??
    text.match(/\bending\s+(?:in\s+)?(\d{4})\b/i)?.[1] ??
    null;
  const reference =
    text.match(/\b(?:ref(?:erence)?(?:\s*(?:no\.?|id))?|utr|txn(?:\s*id)?)[:\s#]*([A-Za-z0-9]{6,})/i)?.[1] ??
    null;

  let occurredAt: string | null = null;
  const dateMatch =
    text.match(/\b(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\b/) ??
    text.match(/\b(\d{1,2}[ \-][A-Za-z]{3,9}[ \-]\d{2,4})\b/) ??
    text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (dateMatch) occurredAt = parseImportDate(dateMatch[1]);

  return {
    type,
    amount: chosen.value,
    title: extractMerchant(text, type),
    occurred_at: occurredAt,
    account_last4: last4,
    reference,
  };
}

/** RFC 4180 CSV rows; delimiter auto-detected (comma, semicolon, tab). */
export function parseCsvRows(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((d) => firstLine.split(d).length - 1);
  const delimiter = [',', ';', '\t'][counts.indexOf(Math.max(...counts))] ?? ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

export type ImportSource = 'bank' | 'money-manager' | 'ivy' | 'generic';

export interface ImportCandidate {
  /** Stable within one parsed file (row index). */
  key: string;
  occurred_at: string;
  type: TransactionType;
  amount: number;
  title: string;
  category_id: string | null;
  category_name: string | null;
  account_name: string | null;
  duplicate: boolean;
  include: boolean;
  tags: string[];
  split_lines: SplitLine[];
}

export interface ImportParseResult {
  source: ImportSource;
  rows: ImportCandidate[];
  failed: number;
}

function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z]/g, '');
}

const HEADER_ALIASES: Record<string, string[]> = {
  date: ['date', 'transactiondate', 'txndate', 'trandate', 'valuedate', 'postingdate'],
  description: [
    'description', 'narration', 'particulars', 'details', 'transactionremarks',
    'remarks', 'note', 'notes', 'title', 'merchant', 'payee', 'name',
  ],
  debit: ['debit', 'withdrawal', 'withdrawals', 'withdrawalamt', 'withdrawalamount', 'withdrawalamountinr', 'debitamount', 'paidout', 'moneyout'],
  credit: ['credit', 'deposit', 'deposits', 'depositamt', 'depositamount', 'depositamountinr', 'creditamount', 'paidin', 'moneyin'],
  amount: ['amount', 'transactionamount', 'amt', 'value'],
  type: ['type', 'transactiontype', 'incomeexpense', 'drcr', 'categorytype'],
  category: ['category', 'subcategory'],
  account: ['account', 'accountname', 'wallet', 'fromaccount'],
};

function columnIndex(headers: string[], field: string): number {
  const aliases = HEADER_ALIASES[field];
  return headers.findIndex((h) => aliases.includes(h));
}

export function normalizeDescription(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function dedupeKey(input: {
  occurred_at: string;
  type: TransactionType;
  amount: number;
  title: string;
}): string {
  return [
    input.occurred_at,
    input.type,
    input.amount.toFixed(2),
    normalizeDescription(input.title),
  ].join('|');
}

/** Flag candidates already in the ledger (or repeated inside the file). */
export function markDuplicates(
  rows: ImportCandidate[],
  existing: Pick<Transaction, 'occurred_at' | 'type' | 'amount' | 'title' | 'is_deleted'>[]
): ImportCandidate[] {
  const seen = new Set(
    existing.filter((t) => t.is_deleted === 0).map((t) => dedupeKey(t))
  );
  return rows.map((row) => {
    const key = dedupeKey(row);
    const duplicate = seen.has(key);
    seen.add(key);
    return { ...row, duplicate, include: row.include && !duplicate };
  });
}

export function applyCategoryRule(
  description: string,
  rules: CategoryRule[],
  categories: Category[],
  type: TransactionType
): string | null {
  const haystack = normalizeDescription(description);
  for (const rule of rules) {
    if (!rule.match || !haystack.includes(normalizeDescription(rule.match))) continue;
    const category = categories.find((c) => c.id === rule.category_id && c.kind === type);
    if (category) return category.id;
  }
  return null;
}

/** Remember description -> category (newest rule for a match wins, cap 100). */
export function learnCategoryRule(
  rules: CategoryRule[],
  description: string,
  categoryId: string,
  workspaceId?: string
): CategoryRule[] {
  const match = normalizeDescription(description).slice(0, 60);
  if (match.length < 3 || !categoryId) return rules;
  // Keyed by (match, workspace): learning in Company never overwrites
  // the rule Home uses for the same description (#35).
  return [
    { match, category_id: categoryId, workspace_id: workspaceId },
    ...rules.filter((r) => !(r.match === match && r.workspace_id === workspaceId)),
  ].slice(0, 100);
}

function matchCategoryByName(
  name: string | null,
  categories: Category[],
  type: TransactionType
): Category | null {
  if (!name) return null;
  const wanted = normalizeDescription(name);
  return (
    categories.find((c) => c.kind === type && normalizeDescription(c.name) === wanted) ??
    categories.find(
      (c) => c.kind === type && wanted.includes(normalizeDescription(c.name)) && c.name.length >= 4
    ) ??
    null
  );
}

const MAX_IMPORT_ROWS = 2000;

/**
 * Parse a bank statement / Money Manager / Ivy Wallet CSV into reviewable
 * candidates. Rows that cannot be understood are counted as failed, never
 * silently invented. Account names from the file are carried for display;
 * the caller maps every row to the one target account the user picks
 * (creating accounts from a CSV is deliberately not automatic).
 */
export function parseImportCsv(
  text: string,
  categories: Category[],
  rules: CategoryRule[]
): ImportParseResult {
  const table = parseCsvRows(text);
  let headerRow = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(table.length, 15); i++) {
    const normalized = table[i].map(normalizeHeader);
    const hasDate = columnIndex(normalized, 'date') >= 0;
    const hasMoney =
      columnIndex(normalized, 'amount') >= 0 ||
      columnIndex(normalized, 'debit') >= 0 ||
      columnIndex(normalized, 'credit') >= 0;
    if (hasDate && hasMoney) {
      headerRow = i;
      headers = normalized;
      break;
    }
  }
  if (headerRow < 0) return { source: 'generic', rows: [], failed: table.length };

  const idx = {
    date: columnIndex(headers, 'date'),
    description: columnIndex(headers, 'description'),
    debit: columnIndex(headers, 'debit'),
    credit: columnIndex(headers, 'credit'),
    amount: columnIndex(headers, 'amount'),
    type: columnIndex(headers, 'type'),
    category: headers.indexOf('category'),
    subcategory: headers.indexOf('subcategory'),
    account: columnIndex(headers, 'account'),
    tags: headers.indexOf('tags'),
    splitCategory: headers.indexOf('splitcategory'),
    splitAmount: headers.indexOf('splitamount'),
    id: headers.indexOf('id'),
  };
  const source: ImportSource =
    headers.includes('incomeexpense') || (idx.category >= 0 && headers.includes('note'))
      ? 'money-manager'
      : idx.category >= 0 && idx.account >= 0 && idx.amount >= 0
        ? 'ivy'
        : idx.debit >= 0 || idx.credit >= 0
          ? 'bank'
          : 'generic';

  const rows: ImportCandidate[] = [];
  let failed = 0;
  for (let i = headerRow + 1; i < table.length && rows.length < MAX_IMPORT_ROWS; i++) {
    const cells = table[i];
    const cell = (index: number) => (index >= 0 ? (cells[index] ?? '').trim() : '');
    const occurredAt = parseImportDate(cell(idx.date));
    if (!occurredAt) {
      failed++;
      continue;
    }
    let type: TransactionType | null = null;
    let amount: number | null = null;
    const debit = idx.debit >= 0 ? parseImportAmount(cell(idx.debit)) : null;
    const credit = idx.credit >= 0 ? parseImportAmount(cell(idx.credit)) : null;
    if (debit !== null && Math.abs(debit) > 0) {
      type = 'expense';
      amount = Math.abs(debit);
    } else if (credit !== null && Math.abs(credit) > 0) {
      type = 'income';
      amount = Math.abs(credit);
    } else if (idx.amount >= 0) {
      const parsed = parseImportAmount(cell(idx.amount));
      if (parsed !== null && parsed !== 0) {
        amount = Math.abs(parsed);
        const typeText = cell(idx.type).toLowerCase();
        if (/income|credit|\bcr\b|received/.test(typeText)) type = 'income';
        else if (/expense|debit|\bdr\b|paid/.test(typeText)) type = 'expense';
        else type = parsed < 0 ? 'expense' : 'income';
        // Money Manager/Ivy amounts are positive with a type column; a
        // generic signed amount without a type column keeps its sign.
        if (idx.type < 0 && source === 'generic' && parsed > 0) type = 'income';
      }
    }
    const splitAmt = idx.splitAmount >= 0 ? parseImportAmount(cell(idx.splitAmount)) : null;
    if ((!type || !amount || amount <= 0) && !(splitAmt && splitAmt > 0)) {
      failed++;
      continue;
    }
    if (!type) type = 'expense';
    if (!amount || amount <= 0) amount = splitAmt ?? 0;
    const categoryName = cell(idx.subcategory) || cell(idx.category) || null;
    const title =
      cleanTitle(cell(idx.description)) ||
      cleanTitle(categoryName ?? '') ||
      (type === 'income' ? 'Imported income' : 'Imported expense');
    const byName = matchCategoryByName(categoryName, categories, type);
    const categoryId =
      byName?.id ?? applyCategoryRule(title, rules, categories, type);
    rows.push({
      key: `row-${i}`,
      occurred_at: occurredAt,
      type,
      amount,
      title,
      category_id: categoryId,
      category_name: categoryName,
      account_name: cell(idx.account) || null,
      duplicate: false,
      include: true,
      tags: normalizeTags(cell(idx.tags)),
      split_lines: [],
      // internal grouping fields stripped below
      ...({ _group: cell(idx.id), _splitCategory: cell(idx.splitCategory), _splitAmount: splitAmt } as object),
    } as ImportCandidate);
  }
  // #20: regroup Khazanix's own split export (one row per line, same id,
  // parent amount on first line only) back into one split entry.
  const grouped: ImportCandidate[] = [];
  for (const row of rows) {
    const extra = row as ImportCandidate & { _group?: string; _splitCategory?: string; _splitAmount?: number | null };
    const { _group, _splitCategory, _splitAmount, ...clean } = extra;
    if (_splitCategory && _splitAmount && _splitAmount > 0) {
      const cat = matchCategoryByName(_splitCategory, categories, clean.type);
      const line: SplitLine = { category_id: cat?.id ?? clean.category_id ?? '', amount: Math.abs(_splitAmount) };
      const prev = grouped[grouped.length - 1];
      if (prev && _group && (prev as { _g?: string })._g === _group) {
        prev.split_lines = [...prev.split_lines, line];
        continue;
      }
      grouped.push({ ...clean, split_lines: [line], ...({ _g: _group } as object) } as ImportCandidate);
    } else {
      grouped.push(clean as ImportCandidate);
    }
  }
  for (const row of grouped) {
    delete (row as { _g?: string })._g;
    if (row.split_lines.length < 2) row.split_lines = [];
    else row.category_id = row.split_lines[0].category_id || row.category_id;
  }
  return { source, rows: grouped, failed };
}
