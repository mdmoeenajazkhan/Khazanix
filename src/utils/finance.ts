import {
  CURRENCY_OPTIONS,
  type Account,
  type Category,
  type CategoryBreakdownItem,
  type DashboardMetrics,
  type FilterScope,
  type RecurringRenewal,
  type RenewalFrequency,
  type SyncMetadata,
  type Transaction,
} from '../types/domain';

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

/**
 * Filters active (non-deleted) records by household scope ('combined' | 'me' | 'spouse').
 */
export function filterByScope<T extends SyncMetadata>(records: T[], scope: FilterScope): T[] {
  return records.filter((record) => {
    if (record.is_deleted === 1) {
      return false;
    }
    if (scope === 'combined') {
      return true;
    }
    return record.created_by === scope;
  });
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
      totalExpenses += tx.amount;
      const root = getRootCategory(tx.category_id, categoryMap) ?? categoryMap.get(tx.category_id);
      const key = root?.id ?? 'uncategorized';
      const existing = spendByRootCategory.get(key);
      if (existing) {
        existing.amount += tx.amount;
      } else {
        spendByRootCategory.set(key, {
          category: root ?? {
            id: 'uncategorized',
            household_id: 'local-household',
            created_by: 'me',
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
          amount: tx.amount,
        });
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
 * Per-account balances reconciled from the full active ledger (household-wide,
 * not period- or scope-filtered, so the figure always reconciles).
 * Credit-card spend drives the balance negative; that is shown as amount owed.
 */
export function computeAccountBalances(
  accounts: Account[],
  transactions: Transaction[]
): AccountBalance[] {
  const activeTx = transactions.filter((tx) => tx.is_deleted === 0);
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
    const root = getRootCategory(tx.category_id, categoryMap);
    const name = root?.name ?? 'Other';
    const existing = byCategory.get(name);
    if (existing) existing.amount += tx.amount;
    else byCategory.set(name, { name, amount: tx.amount });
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
  referenceDate: Date = new Date()
): number {
  return renewals.filter(
    (r) => r.is_deleted === 0 && daysUntilDate(r.next_due_date, referenceDate) < 0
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
