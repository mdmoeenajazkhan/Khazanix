import {
  CURRENCY_OPTIONS,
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
  referenceDate: Date = new Date()
): DashboardMetrics {
  const scopedTx = filterByScope(transactions, scope);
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
