import {
  CURRENCY_OPTIONS,
  DEFAULT_OWNER_MEMBER_ID,
  type Account,
  type Attachment,
  type Category,
  type CategoryBreakdownItem,
  type DashboardMetrics,
  type FilterScope,
  type MemberId,
  type RecurringRenewal,
  type RenewalFrequency,
  type SyncMetadata,
  type Transaction,
} from '../types/domain';
import { categoryAmounts, normalizeTags } from './ledger';

const MONTHS_BY_FREQUENCY: Record<RenewalFrequency, number> = {
  monthly: 1,
  quarterly: 3,
  half_yearly: 6,
  annual: 12,
};

/**
 * Formats a numeric value using locale-aware grouping (defaulting to Indian grouping `en-IN` for INR).
 */
export function formatCurrency(
  amount: number,
  currencySymbol = '₹',
  currencyCode = 'INR',
  options?: { signed?: boolean; maximumFractionDigits?: number }
): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const option = CURRENCY_OPTIONS.find((item) => item.code === currencyCode);
  const locale = option?.locale ?? 'en-IN';
  const maxDigits = options?.maximumFractionDigits ?? (Math.abs(safeAmount % 1) < 0.005 ? 0 : 2);
  const absFormatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDigits,
  }).format(Math.abs(safeAmount));

  if (safeAmount < 0) {
    return `-${currencySymbol}${absFormatted}`;
  }
  if (options?.signed && safeAmount > 0) {
    return `+${currencySymbol}${absFormatted}`;
  }
  return `${currencySymbol}${absFormatted}`;
}

/**
 * Returns today's date as YYYY-MM-DD in local time.
 */
export function todayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Adds a number of days to a YYYY-MM-DD date (or Date) and returns YYYY-MM-DD.
 */
export function addDaysIsoDate(base: Date | string, days: number): string {
  const d = typeof base === 'string' ? parseIsoDateLocal(base) : new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + days);
  return todayIsoDate(d);
}

/**
 * Parses YYYY-MM-DD into a local midnight Date to avoid timezone drift across India/UTC/US.
 */
export function parseIsoDateLocal(dateStr: string): Date {
  const [yStr, mStr, dStr] = dateStr.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    const fallback = new Date();
    return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
  }
  return new Date(y, m - 1, d);
}

/**
 * Formats a YYYY-MM-DD string into a compact human-readable label (e.g., "14 Jan 2027").
 */
export function formatShortDate(dateStr: string): string {
  const d = parseIsoDateLocal(dateStr);
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Calculates whole days from referenceDate (default today) to isoDate.
 * Negative values indicate overdue dates.
 */
export function daysUntilDate(isoDate: string, referenceDate: Date = new Date()): number {
  const todayMidnight = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const targetMidnight = parseIsoDateLocal(isoDate);
  const diffMs = targetMidnight.getTime() - todayMidnight.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

/**
 * Returns the annual equivalent cost of a recurring renewal.
 */
export function annualEquivalentForRenewal(
  amount: number,
  frequency: RenewalFrequency
): number {
  const months = MONTHS_BY_FREQUENCY[frequency];
  return (Math.max(0, amount) * 12) / months;
}

/**
 * Calculates the monthly sinking-fund reserve required for a renewal.
 * Example: annual ₹24,000 => ₹2,000/month.
 */
export function monthlyReserveForRenewal(
  renewal: Pick<RecurringRenewal, 'amount' | 'frequency'>
): number {
  const months = MONTHS_BY_FREQUENCY[renewal.frequency];
  return Math.max(0, renewal.amount) / months;
}

/**
 * Sums the total monthly sinking-fund reserve across active renewals.
 */
export function totalMonthlyReserve(renewals: RecurringRenewal[]): number {
  return renewals
    .filter((item) => item.is_deleted === 0)
    .reduce((sum, item) => sum + monthlyReserveForRenewal(item), 0);
}

/**
 * Advances a YYYY-MM-DD due date by the renewal frequency, clamping to month-end safely
 * (e.g., 2026-01-31 + monthly => 2026-02-28).
 */
export function advanceRenewalDueDate(
  currentIsoDate: string,
  frequency: RenewalFrequency
): string {
  const [yStr, mStr, dStr] = currentIsoDate.split('-');
  const year = Number(yStr);
  const monthIndex = Number(mStr) - 1;
  const day = Number(dStr);
  const stepMonths = MONTHS_BY_FREQUENCY[frequency];

  const totalMonths = year * 12 + monthIndex + stepMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12;
  const lastDayOfTargetMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
  const clampedDay = Math.min(Math.max(1, day), lastDayOfTargetMonth);

  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/** Active (non-deleted) records, no scope/visibility filtering. Catalog lists only. */
export function activeRecords<T extends SyncMetadata>(records: T[]): T[] {
  return records.filter((record) => record.is_deleted === 0);
}

/**
 * Privacy contract (D2 + D-7): a private record is visible ONLY in its
 * creator's own scope. Combined hides every member's private records;
 * another member's scope hides them too. Shared records show in Combined
 * and in their creator's scope.
 */
export function isVisibleInScope(record: SyncMetadata, scope: FilterScope): boolean {
  if (record.is_deleted === 1) return false;
  if (record.visibility === 'private') return scope === record.created_by;
  if (scope === 'combined') return true;
  return record.created_by === scope;
}

/**
 * Filters active records by household scope, enforcing D2 private hiding.
 * Every list and aggregate surface must go through this (or a helper built
 * on it) so private entries cannot leak via totals, search, or balances.
 */
export function filterByScope<T extends SyncMetadata>(records: T[], scope: FilterScope): T[] {
  return records.filter((record) => isVisibleInScope(record, scope));
}

/**
 * Returns true if the renewal is active and due within `withinDays` (including overdue items).
 */
export function isRenewalUpcoming(
  renewal: RecurringRenewal,
  withinDays = 60,
  referenceDate: Date = new Date()
): boolean {
  if (renewal.is_deleted === 1) {
    return false;
  }
  return daysUntilDate(renewal.next_due_date, referenceDate) <= withinDays;
}

/**
 * Computes human-readable frequency label.
 */
export function frequencyLabel(frequency: RenewalFrequency): string {
  switch (frequency) {
    case 'monthly':
      return 'Monthly';
    case 'quarterly':
      return 'Quarterly';
    case 'half_yearly':
      return 'Half-Yearly';
    case 'annual':
      return 'Annual';
  }
}

/**
 * Resolves a category's top-level parent category (for clean Dashboard rollups).
 */
export function getRootCategory(categoryId: string, categoryMap: Map<string, Category>): Category | undefined {
  let current = categoryMap.get(categoryId);
  const visited = new Set<string>();
  while (current?.parent_id && !visited.has(current.id)) {
    visited.add(current.id);
    const parent = categoryMap.get(current.parent_id);
    if (!parent) break;
    current = parent;
  }
  return current;
}

/**
 * Builds the full category display label, e.g., "Travel · Flights" or "Home & Living".
 */
export function getCategoryDisplayName(categoryId: string, categoryMap: Map<string, Category>): string {
  const cat = categoryMap.get(categoryId);
  if (!cat) return 'Uncategorized';
  if (!cat.parent_id) return cat.name;
  const parent = categoryMap.get(cat.parent_id);
  return parent ? `${parent.name} · ${cat.name}` : cat.name;
}

/**
 * Computes summary metrics for the Dashboard respecting the active scope toggle.
 */
export function computeDashboardMetrics(
  transactions: Transaction[],
  renewals: RecurringRenewal[],
  categories: Category[],
  scope: FilterScope,
  referenceDate: Date = new Date(),
  range?: DateRange | null
): DashboardMetrics {
  const scopedTx = filterByScope(transactions, scope).filter(
    (tx) => !range || isDateInRange(tx.occurred_at, range)
  );
  const scopedRenewals = filterByScope(renewals, scope);
  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  let totalIncome = 0;
  let totalExpenses = 0;
  const spendByRootCategory = new Map<string, { category: Category; amount: number }>();

  for (const tx of scopedTx) {
    if (tx.type === 'income') {
      totalIncome += tx.amount;
    } else {
      totalExpenses += tx.amount; // parent total once (#20 splits)
      for (const line of categoryAmounts(tx)) {
      const root = getRootCategory(line.category_id, categoryMap) ?? categoryMap.get(line.category_id);
      const key = root?.id ?? 'uncategorized';
      const existing = spendByRootCategory.get(key);
      if (existing) {
        existing.amount += line.amount;
      } else {
        spendByRootCategory.set(key, {
          category: root ?? {
            id: 'uncategorized',
            household_id: 'local-household',
            created_by: DEFAULT_OWNER_MEMBER_ID,
            updated_at: '',
            is_deleted: 0,
            visibility: 'shared',
            name: 'Other',
            parent_id: null,
            kind: 'expense',
            icon: 'pricetag-outline',
            color: '#94A3B8',
            is_sample: 0,
          },
          amount: line.amount,
        });
      }
      }
    }
  }

  const categoryBreakdown: CategoryBreakdownItem[] = Array.from(spendByRootCategory.values())
    .sort((a, b) => b.amount - a.amount)
    .map(({ category, amount }) => ({
      categoryId: category.id,
      categoryName: category.name,
      color: category.color,
      icon: category.icon,
      amount,
      percentage: totalExpenses > 0 ? (amount / totalExpenses) * 100 : 0,
    }));

  const upcomingRenewals60d = scopedRenewals
    .filter((r) => isRenewalUpcoming(r, 60, referenceDate))
    .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date));

  const upcomingRenewalsTotal60d = upcomingRenewals60d.reduce((sum, r) => sum + r.amount, 0);

  return {
    totalIncome,
    totalExpenses,
    netCashFlow: totalIncome - totalExpenses,
    monthlyReserveNeeded: totalMonthlyReserve(scopedRenewals),
    categoryBreakdown,
    upcomingRenewals60d,
    upcomingRenewalsTotal60d,
  };
}

/* ------------------------------------------------------------------ */
/* UI-2: periods, balances, insight, cash-flow series, due-next        */
/* ------------------------------------------------------------------ */

export type PeriodKey = 'this_month' | 'last_month' | 'this_fy' | 'custom';

/** Inclusive YYYY-MM-DD range. Lexicographic compare is chronological. */
export interface DateRange {
  start: string;
  end: string;
  label: string;
}

function isoOf(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function lastDayOfMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Resolves a Home period to an inclusive date range.
 * Indian financial year runs 1 April – 31 March.
 * Custom ranges are normalised so start <= end.
 */
export function periodRange(
  key: PeriodKey,
  referenceDate: Date = new Date(),
  custom?: { start: string; end: string } | null
): DateRange {
  const y = referenceDate.getFullYear();
  const m = referenceDate.getMonth();
  switch (key) {
    case 'this_month':
      return {
        start: isoOf(y, m, 1),
        end: isoOf(y, m, lastDayOfMonth(y, m)),
        label: `${MONTH_NAMES[m]} ${y}`,
      };
    case 'last_month': {
      const ly = m === 0 ? y - 1 : y;
      const lm = m === 0 ? 11 : m - 1;
      return {
        start: isoOf(ly, lm, 1),
        end: isoOf(ly, lm, lastDayOfMonth(ly, lm)),
        label: `${MONTH_NAMES[lm]} ${ly}`,
      };
    }
    case 'this_fy': {
      const fyStartYear = m >= 3 ? y : y - 1;
      return {
        start: isoOf(fyStartYear, 3, 1),
        end: isoOf(fyStartYear + 1, 2, 31),
        label: `FY ${fyStartYear}–${String(fyStartYear + 1).slice(2)}`,
      };
    }
    case 'custom': {
      const start = custom?.start ?? todayIsoDate(referenceDate);
      const end = custom?.end ?? start;
      const [lo, hi] = start <= end ? [start, end] : [end, start];
      return { start: lo, end: hi, label: `${formatShortDate(lo)} – ${formatShortDate(hi)}` };
    }
  }
}

export function isDateInRange(isoDate: string, range: DateRange): boolean {
  return isoDate >= range.start && isoDate <= range.end;
}

export interface AccountBalance {
  account: Account;
  /** opening_balance + Σincome − Σexpense over the whole active ledger. */
  balance: number;
  isCreditCard: boolean;
  /** For credit cards: amount owed (positive), 0 when in credit. */
  amountOwed: number;
}

/**
 * Per-account balances from the full ledger visible in `scope` (all-time,
 * not period-filtered). In Combined that is shared entries only; in a
 * member's scope it is that member's entries incl. their private ones.
 * Credit-card spend drives the balance negative; that is shown as amount owed.
 */
export function computeAccountBalances(
  accounts: Account[],
  transactions: Transaction[],
  scope: FilterScope = 'combined'
): AccountBalance[] {
  // Same visibility filter as the lists: private entries never move a
  // balance shown outside the owner's scope (D2). Opening balance is shared
  // account setup, so it is always included.
  const activeTx = filterByScope(transactions, scope);
  return accounts
    .filter((account) => account.is_deleted === 0)
    .map((account) => {
      let balance = account.opening_balance;
      for (const tx of activeTx) {
        if (tx.account_id !== account.id) continue;
        balance += tx.type === 'income' ? tx.amount : -tx.amount;
      }
      const isCreditCard = account.type === 'credit_card';
      return {
        account,
        balance,
        isCreditCard,
        amountOwed: isCreditCard ? Math.max(0, -balance) : 0,
      };
    });
}

export interface HomeInsight {
  topCategory: { name: string; amount: number; percentage: number } | null;
  topTrip: { tag: string; amount: number } | null;
}

/** Top spend category (root rollup) and top trip tag for a period + scope. */
export function computeHomeInsight(
  transactions: Transaction[],
  categories: Category[],
  scope: FilterScope,
  range: DateRange
): HomeInsight {
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const expenses = filterByScope(transactions, scope).filter(
    (tx) => tx.type === 'expense' && isDateInRange(tx.occurred_at, range)
  );
  const total = expenses.reduce((sum, tx) => sum + tx.amount, 0);
  const byCategory = new Map<string, { name: string; amount: number }>();
  const byTrip = new Map<string, number>();
  for (const tx of expenses) {
    for (const line of categoryAmounts(tx)) {
    const root = getRootCategory(line.category_id, categoryMap);
    const name = root?.name ?? 'Other';
    const existing = byCategory.get(name);
    if (existing) existing.amount += line.amount;
    else byCategory.set(name, { name, amount: line.amount });
    }
    if (tx.trip_tag) byTrip.set(tx.trip_tag, (byTrip.get(tx.trip_tag) ?? 0) + tx.amount);
  }
  const topCategoryEntry = [...byCategory.values()].sort((a, b) => b.amount - a.amount)[0];
  const topTripEntry = [...byTrip.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    topCategory: topCategoryEntry
      ? {
          ...topCategoryEntry,
          percentage: total > 0 ? (topCategoryEntry.amount / total) * 100 : 0,
        }
      : null,
    topTrip: topTripEntry ? { tag: topTripEntry[0], amount: topTripEntry[1] } : null,
  };
}

export interface MonthlyCashFlow {
  /** YYYY-MM */
  monthKey: string;
  label: string;
  income: number;
  expenses: number;
}

/** Income vs expense for the last `months` calendar months incl. current. */
export function monthlyCashFlowSeries(
  transactions: Transaction[],
  scope: FilterScope,
  months = 6,
  referenceDate: Date = new Date()
): MonthlyCashFlow[] {
  const scoped = filterByScope(transactions, scope);
  const series: MonthlyCashFlow[] = [];
  for (let offset = months - 1; offset >= 0; offset -= 1) {
    const totalMonths = referenceDate.getFullYear() * 12 + referenceDate.getMonth() - offset;
    const year = Math.floor(totalMonths / 12);
    const monthIndex = totalMonths % 12;
    const monthKey = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
    let income = 0;
    let expenses = 0;
    for (const tx of scoped) {
      if (!tx.occurred_at.startsWith(monthKey)) continue;
      if (tx.type === 'income') income += tx.amount;
      else expenses += tx.amount;
    }
    series.push({
      monthKey,
      label: MONTH_NAMES[monthIndex].slice(0, 3),
      income,
      expenses,
    });
  }
  return series;
}

/** Renewals due within `withinDays` (overdue included), soonest first. */
export function dueNextRenewals(
  renewals: RecurringRenewal[],
  scope: FilterScope,
  withinDays = 60,
  referenceDate: Date = new Date()
): RecurringRenewal[] {
  return filterByScope(renewals, scope)
    .filter((r) => isRenewalUpcoming(r, withinDays, referenceDate))
    .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date));
}

/** Count of overdue renewals (for the tab badge; household-wide). */
export function overdueRenewalCount(
  renewals: RecurringRenewal[],
  referenceDate: Date = new Date(),
  scope: FilterScope = 'combined'
): number {
  return filterByScope(renewals, scope).filter(
    (r) => daysUntilDate(r.next_due_date, referenceDate) < 0
  ).length;
}

/** Most recent active entries for a scope, newest first. */
export function recentTransactions(
  transactions: Transaction[],
  scope: FilterScope,
  limit = 5
): Transaction[] {
  return filterByScope(transactions, scope)
    .slice()
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.updated_at.localeCompare(a.updated_at))
    .slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* UI-3: capture helpers, ledger grouping/filters, edit metadata       */
/* ------------------------------------------------------------------ */

/** Title for a saved entry: the typed title, else the category name. */
export function resolveTransactionTitle(title: string, categoryName: string): string {
  return title.trim() || categoryName;
}

/**
 * Category ids ordered for Quick Add: most-used first (frequency, then
 * recency), restricted to the entry type. Only categories visible in the
 * member's own scope count, so private habits do not leak across members.
 */
export function recentFrequentCategoryIds(
  transactions: Transaction[],
  categories: Category[],
  type: 'income' | 'expense',
  member: MemberId,
  limit = 8
): string[] {
  const kindById = new Map(categories.map((c) => [c.id, c.kind]));
  const stats = new Map<string, { count: number; latest: string }>();
  for (const tx of filterByScope(transactions, member)) {
    if (tx.type !== type || kindById.get(tx.category_id) !== type) continue;
    const existing = stats.get(tx.category_id);
    if (existing) {
      existing.count += 1;
      if (tx.occurred_at > existing.latest) existing.latest = tx.occurred_at;
    } else {
      stats.set(tx.category_id, { count: 1, latest: tx.occurred_at });
    }
  }
  return [...stats.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].latest.localeCompare(a[1].latest))
    .slice(0, limit)
    .map(([id]) => id);
}

/** Recent distinct titles for description suggestions, newest first. */
export function recentTitleSuggestions(
  transactions: Transaction[],
  member: MemberId,
  query = '',
  limit = 5
): string[] {
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  const titles: string[] = [];
  const sorted = filterByScope(transactions, member)
    .slice()
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.updated_at.localeCompare(a.updated_at));
  for (const tx of sorted) {
    const title = tx.title.trim();
    const key = title.toLowerCase();
    if (!title || seen.has(key)) continue;
    if (q && !key.includes(q)) continue;
    seen.add(key);
    titles.push(title);
    if (titles.length >= limit) break;
  }
  return titles;
}

export interface LedgerFilters {
  search?: string;
  type?: 'all' | 'income' | 'expense';
  tripTag?: string | null;
  /** Root or leaf category id; matches the category and its children. */
  categoryId?: string | null;
  accountId?: string | null;
  tag?: string | null;
}

/** Ledger search + filter combination over already scope-filtered rows. */
export function filterLedgerTransactions(
  transactions: Transaction[],
  categories: Category[],
  accounts: Account[],
  filters: LedgerFilters
): Transaction[] {
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const q = (filters.search ?? '').trim().toLowerCase();
  return transactions.filter((tx) => {
    if (filters.type && filters.type !== 'all' && tx.type !== filters.type) return false;
    if (filters.tripTag && tx.trip_tag !== filters.tripTag) return false;
    if (filters.accountId && tx.account_id !== filters.accountId) return false;
    if (filters.tag && !(tx.tags ?? []).includes(filters.tag)) return false;
    if (filters.categoryId) {
      const match = categoryAmounts(tx).some((line) => {
        const root = getRootCategory(line.category_id, categoryMap);
        return line.category_id === filters.categoryId || root?.id === filters.categoryId;
      });
      if (!match) return false;
    }
    if (!q) return true;
    const haystack = [
      tx.title, tx.notes ?? '', tx.trip_tag ?? '', (tx.tags ?? []).join(' '),
      accountMap.get(tx.account_id)?.name ?? '',
      ...categoryAmounts(tx).map((l) => getCategoryDisplayName(l.category_id, categoryMap)),
    ].join(' ').toLowerCase();
    return q.split(/\s+/).every((token) => haystack.includes(token.replace(/^#/, '')));
  });
}

/** "Today" / "Yesterday" / "28 Dec 2026" for a ledger day group. */
export function ledgerDayLabel(isoDate: string, referenceDate: Date = new Date()): string {
  const diff = daysUntilDate(isoDate, referenceDate);
  if (diff === 0) return 'Today';
  if (diff === -1) return 'Yesterday';
  return formatShortDate(isoDate);
}

export interface LedgerDayGroup {
  date: string;
  label: string;
  /** Signed net for the day: income − expense. */
  net: number;
  transactions: Transaction[];
}

/** Groups ledger rows by day, newest day first, rows newest first in a day. */
export function groupTransactionsByDate(
  transactions: Transaction[],
  referenceDate: Date = new Date()
): LedgerDayGroup[] {
  const byDate = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    const list = byDate.get(tx.occurred_at);
    if (list) list.push(tx);
    else byDate.set(tx.occurred_at, [tx]);
  }
  return [...byDate.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, rows]) => ({
      date,
      label: ledgerDayLabel(date, referenceDate),
      net: rows.reduce((sum, tx) => sum + (tx.type === 'income' ? tx.amount : -tx.amount), 0),
      transactions: rows
        .slice()
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    }));
}

export interface TransactionEditFields {
  account_id: string;
  category_id: string;
  type: Transaction['type'];
  amount: number;
  occurred_at: string;
  title: string;
  notes: string | null;
  trip_tag: string | null;
  visibility: Transaction['visibility'];
  tags?: string[];
  split_lines?: Transaction['split_lines'];
}

/**
 * Applies an edit preserving sync identity: id, household_id, created_by,
 * is_deleted, renewal link and sample flag never change; updated_at refreshes.
 */
export function applyTransactionUpdate(
  existing: Transaction,
  fields: TransactionEditFields,
  updatedAt: string
): Transaction {
  return {
    ...existing,
    account_id: fields.account_id,
    category_id: fields.category_id,
    type: fields.type,
    amount: Math.abs(fields.amount),
    occurred_at: fields.occurred_at,
    title: fields.title.trim(),
    notes: fields.notes?.trim() || null,
    trip_tag: fields.trip_tag?.trim() || null,
    visibility: fields.visibility,
    tags: normalizeTags(fields.tags ?? existing.tags ?? []),
    split_lines: fields.split_lines ?? existing.split_lines ?? [],
    updated_at: updatedAt,
  };
}

/** Undo of a soft delete: same record, active again, updated_at refreshed. */
export function applyTransactionRestore(existing: Transaction, updatedAt: string): Transaction {
  return { ...existing, is_deleted: 0, updated_at: updatedAt };
}

/* ------------------------------------------------------------------ */
/* UI-4: renewals grouping/progress, vault search, edit metadata      */
/* ------------------------------------------------------------------ */


export type RenewalGroupKey = 'overdue' | 'due_30' | 'later';
export interface RenewalGroup { key: RenewalGroupKey; label: string; renewals: RecurringRenewal[]; }

/** Due-date ordered groups: Overdue (<0d), Due in 30 days (0–30d), Later (>30d). */
export function groupRenewalsByDue(
  renewals: RecurringRenewal[],
  referenceDate: Date = new Date()
): RenewalGroup[] {
  const sorted = renewals
    .filter((r) => r.is_deleted === 0)
    .slice()
    .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date) || a.title.localeCompare(b.title));
  const groups: RenewalGroup[] = [
    { key: 'overdue', label: 'Overdue', renewals: [] },
    { key: 'due_30', label: 'Due in 30 days', renewals: [] },
    { key: 'later', label: 'Later', renewals: [] },
  ];
  for (const renewal of sorted) {
    const days = daysUntilDate(renewal.next_due_date, referenceDate);
    groups[days < 0 ? 0 : days <= 30 ? 1 : 2].renewals.push(renewal);
  }
  return groups.filter((g) => g.renewals.length > 0);
}

function shiftMonthsIso(isoDate: string, deltaMonths: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const total = y * 12 + (m - 1) + deltaMonths;
  const ty = Math.floor(total / 12);
  const tm = total % 12;
  const day = Math.min(d, lastDayOfMonth(ty, tm));
  return isoOf(ty, tm, day);
}

export interface ReserveProgress {
  /** Amount that should be set aside by now, capped at the renewal amount. */
  setAside: number;
  target: number;
  fraction: number;
  monthsElapsed: number;
  cycleMonths: number;
}

/**
 * Sinking-fund progress for the current cycle: elapsed share of the cycle
 * (from cycle start, or last payment if later) × monthly reserve, capped.
 * Overdue renewals read as fully set aside — the money should be ready.
 */
export function reserveProgressForRenewal(
  renewal: Pick<RecurringRenewal, 'amount' | 'frequency' | 'next_due_date' | 'last_paid_at'>,
  referenceDate: Date = new Date()
): ReserveProgress {
  const cycleMonths = MONTHS_BY_FREQUENCY[renewal.frequency];
  const target = Math.max(0, renewal.amount);
  const due = renewal.next_due_date;
  let start = shiftMonthsIso(due, -cycleMonths);
  if (renewal.last_paid_at && renewal.last_paid_at > start && renewal.last_paid_at < due) {
    start = renewal.last_paid_at;
  }
  const today = todayIsoDate(referenceDate);
  const totalDays = Math.max(1, daysUntilDate(due, parseIsoDateLocal(start)));
  const elapsedDays = Math.min(totalDays, Math.max(0, daysUntilDate(today, parseIsoDateLocal(start))));
  const fraction = target === 0 ? 1 : elapsedDays / totalDays;
  return {
    setAside: Math.min(target, target * fraction),
    target,
    fraction,
    monthsElapsed: fraction * cycleMonths,
    cycleMonths,
  };
}

export interface RenewalEditFields {
  title: string;
  category_id: string;
  account_id: string | null;
  amount: number;
  frequency: RenewalFrequency;
  next_due_date: string;
  auto_debit: boolean;
  provider: string | null;
  policy_number: string | null;
  notes: string | null;
  reminders_enabled?: boolean;
  visibility: RecurringRenewal['visibility'];
}

/** Edit preserving id/household_id/created_by/is_deleted/last_paid_at/is_sample. */
export function applyRenewalUpdate(
  existing: RecurringRenewal,
  fields: RenewalEditFields,
  updatedAt: string
): RecurringRenewal {
  return {
    ...existing,
    title: fields.title.trim(),
    category_id: fields.category_id,
    account_id: fields.account_id,
    amount: Math.abs(fields.amount),
    frequency: fields.frequency,
    next_due_date: fields.next_due_date,
    auto_debit: fields.auto_debit ? 1 : 0,
    provider: fields.provider?.trim() || null,
    policy_number: fields.policy_number?.trim() || null,
    notes: fields.notes?.trim() || null,
    reminders_enabled: fields.reminders_enabled === false ? 0 : 1,
    visibility: fields.visibility,
    updated_at: updatedAt,
  };
}

export function applyRenewalRestore(existing: RecurringRenewal, updatedAt: string): RecurringRenewal {
  return { ...existing, is_deleted: 0, updated_at: updatedAt };
}

export interface AttachmentEditFields {
  title: string;
  attachment_type: Attachment['attachment_type'];
  linked_entity_type: Attachment['linked_entity_type'];
  linked_entity_id: string | null;
  file_name: string | null;
  mime_type: string | null;
  local_file_uri: string | null;
  provider: string | null;
  policy_number: string | null;
  notes: string | null;
  expiry_date?: string | null;
  visibility: Attachment['visibility'];
}

/** Edit/attach preserving id/household_id/created_by/is_deleted/is_sample. */
export function applyAttachmentUpdate(
  existing: Attachment,
  fields: AttachmentEditFields,
  updatedAt: string
): Attachment {
  return {
    ...existing,
    title: fields.title.trim(),
    attachment_type: fields.attachment_type,
    linked_entity_type: fields.linked_entity_type,
    linked_entity_id: fields.linked_entity_id,
    file_name: fields.file_name?.trim() || null,
    mime_type: fields.mime_type?.trim() || null,
    local_file_uri: fields.local_file_uri,
    provider: fields.provider?.trim() || null,
    policy_number: fields.policy_number?.trim() || null,
    notes: fields.notes?.trim() || null,
    expiry_date: fields.expiry_date?.trim() || null,
    visibility: fields.visibility,
    updated_at: updatedAt,
  };
}

export function applyAttachmentRestore(existing: Attachment, updatedAt: string): Attachment {
  return { ...existing, is_deleted: 0, updated_at: updatedAt };
}

export function isImageAttachment(item: Pick<Attachment, 'mime_type' | 'file_name' | 'local_file_uri'>): boolean {
  if (!item.local_file_uri) return false;
  if (item.mime_type?.startsWith('image/')) return true;
  return /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(item.file_name ?? item.local_file_uri);
}

/** Every whitespace-separated token must match title/provider/policy/file/notes/type. */
export function searchVaultItems<T extends Attachment>(items: T[], query: string): T[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return items;
  return items.filter((item) => {
    const haystack = [
      item.title, item.provider, item.policy_number, item.file_name,
      item.notes, item.attachment_type,
    ].filter(Boolean).join(' ').toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
