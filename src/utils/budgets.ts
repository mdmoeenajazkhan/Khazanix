import type {
  Category,
  CategoryBudget,
  FilterScope,
  HouseholdMember,
  MemberId,
  RecurringRenewal,
  Transaction,
} from '../types/domain';
import {
  filterByScope,
  formatCurrency,
  getCategoryDisplayName,
  getRootCategory,
  monthlyReserveForRenewal,
  todayIsoDate,
} from './finance';
import { actorCapabilityError, scopedRecordWriteError } from './capabilities';
import { categoryAmounts } from './ledger';

/**
 * Category budgets with pace + monthly household review (#18).
 *
 * Model: a budget is either a household budget (`member_id = null`),
 * evaluated in Combined scope against shared spend only, or a personal
 * budget (`member_id` set), evaluated only in that member's scope
 * against their own spend (their shared + private entries, via
 * filterByScope). The two kinds are never summed together, so a rupee
 * is never double-counted. A parent-category budget includes spend in
 * its child categories; when both a parent and a child have budgets,
 * each is shown on its own row, but totals count only the parent
 * (the outermost budgeted category) for the same reason.
 *
 * Rollover: when on, last month's unspent amount (never overspend)
 * carries into this month only. One month, computed from transaction
 * history, so it needs no stored state and cannot build a phantom
 * cushion from months before the budget existed.
 */

export interface MonthRange {
  /** YYYY-MM */
  key: string;
  start: string; // YYYY-MM-DD inclusive
  end: string; // YYYY-MM-DD inclusive
  label: string; // e.g. December 2026
  daysInMonth: number;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function monthRange(year: number, monthIndex: number): MonthRange {
  const y = year + Math.floor(monthIndex / 12);
  const m = ((monthIndex % 12) + 12) % 12;
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const mm = String(m + 1).padStart(2, '0');
  return {
    key: `${y}-${mm}`,
    start: `${y}-${mm}-01`,
    end: `${y}-${mm}-${String(daysInMonth).padStart(2, '0')}`,
    label: `${MONTH_NAMES[m]} ${y}`,
    daysInMonth,
  };
}

export function monthRangeOf(date: Date): MonthRange {
  return monthRange(date.getFullYear(), date.getMonth());
}

export function shiftMonth(range: MonthRange, delta: number): MonthRange {
  const [y, m] = range.key.split('-').map(Number);
  return monthRange(y, m - 1 + delta);
}

/** Budgets that belong to a scope: household in Combined, own in a member scope. */
export function budgetsForScope(budgets: CategoryBudget[], scope: FilterScope): CategoryBudget[] {
  return budgets.filter(
    (b) =>
      b.is_deleted === 0 &&
      (scope === 'combined' ? b.member_id === null : b.member_id === scope)
  );
}

function categoryTreeIds(categoryId: string, categories: Category[]): Set<string> {
  const ids = new Set<string>([categoryId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of categories) {
      if (c.parent_id && ids.has(c.parent_id) && !ids.has(c.id)) {
        ids.add(c.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** Expense spend for one budget in one month, scope/private filtered. */
export function spentForBudget(
  budget: CategoryBudget,
  transactions: Transaction[],
  categories: Category[],
  range: MonthRange
): number {
  const scope: FilterScope = budget.member_id ?? 'combined';
  const tree = categoryTreeIds(budget.category_id, categories);
  return filterByScope(transactions, scope)
    .filter((tx) => tx.type === 'expense' && tx.occurred_at >= range.start && tx.occurred_at <= range.end)
    .reduce((sum, tx) => sum + categoryAmounts(tx).filter((l) => tree.has(l.category_id)).reduce((s, l) => s + l.amount, 0), 0);
}

/**
 * Amount carried into `range` from last month (0 when rollover is
 * off): last month's unspent base amount, never negative.
 */
export function rolloverCarry(
  budget: CategoryBudget,
  transactions: Transaction[],
  categories: Category[],
  range: MonthRange
): number {
  if (budget.rollover !== 1) return 0;
  const previous = shiftMonth(range, -1);
  const spent = spentForBudget(budget, transactions, categories, previous);
  return Math.max(0, budget.monthly_amount - spent);
}

export type BudgetPaceStatus = 'over' | 'fast' | 'on_track' | 'comfortable';

export interface BudgetProgress {
  budget: CategoryBudget;
  categoryName: string;
  color: string;
  /** monthly_amount + rollover carry. */
  effectiveAmount: number;
  carry: number;
  spent: number;
  left: number;
  /** 0..1+ fraction of effectiveAmount spent. */
  fraction: number;
  /** Spend expected by today if it were spread evenly over the month. */
  expectedByToday: number;
  status: BudgetPaceStatus;
  /** Plain-language pace line, e.g. "A bit fast for the 12th". */
  paceLabel: string;
  /** True when an ancestor category also has a budget in this scope. */
  hasBudgetedAncestor: boolean;
}

function ordinal(day: number): string {
  if (day >= 11 && day <= 13) return `${day}th`;
  switch (day % 10) {
    case 1: return `${day}st`;
    case 2: return `${day}nd`;
    case 3: return `${day}rd`;
    default: return `${day}th`;
  }
}

export function budgetProgress(
  budgets: CategoryBudget[],
  transactions: Transaction[],
  categories: Category[],
  scope: FilterScope,
  range: MonthRange,
  referenceDate: Date = new Date()
): BudgetProgress[] {
  const scoped = budgetsForScope(budgets, scope);
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const budgetedIds = new Set(scoped.map((b) => b.category_id));
  const today = todayIsoDate(referenceDate);
  const elapsedFraction =
    today < range.start
      ? 0
      : today > range.end
        ? 1
        : referenceDate.getDate() / range.daysInMonth;

  return scoped
    .map((budget) => {
      const category = categoryMap.get(budget.category_id);
      const carry = rolloverCarry(budget, transactions, categories, range);
      const effectiveAmount = budget.monthly_amount + carry;
      const spent = spentForBudget(budget, transactions, categories, range);
      const left = effectiveAmount - spent;
      const expectedByToday = effectiveAmount * elapsedFraction;
      let status: BudgetPaceStatus;
      let paceLabel: string;
      if (spent > effectiveAmount) {
        status = 'over';
        paceLabel = 'Over for this month — next month is a fresh start';
      } else if (elapsedFraction >= 1) {
        status = spent >= effectiveAmount * 0.9 ? 'on_track' : 'comfortable';
        paceLabel = 'Month finished within budget';
      } else if (spent > expectedByToday * 1.15 && spent > 0) {
        status = 'fast';
        paceLabel = `A bit fast for the ${ordinal(referenceDate.getDate())}`;
      } else if (spent < expectedByToday * 0.6) {
        status = 'comfortable';
        paceLabel = 'Comfortably within budget';
      } else {
        status = 'on_track';
        paceLabel = 'On track for this month';
      }
      // Ancestor check: walk parents looking for another budget.
      let hasBudgetedAncestor = false;
      let parentId = category?.parent_id ?? null;
      const seen = new Set<string>();
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId);
        if (budgetedIds.has(parentId)) {
          hasBudgetedAncestor = true;
          break;
        }
        parentId = categoryMap.get(parentId)?.parent_id ?? null;
      }
      return {
        budget,
        categoryName: getCategoryDisplayName(budget.category_id, categoryMap),
        color: category?.color ?? '#94A3B8',
        effectiveAmount,
        carry,
        spent,
        left,
        fraction: effectiveAmount > 0 ? spent / effectiveAmount : 0,
        expectedByToday,
        status,
        paceLabel,
        hasBudgetedAncestor,
      };
    })
    .sort((a, b) => b.fraction - a.fraction || a.categoryName.localeCompare(b.categoryName));
}

export interface BudgetTotals {
  /** Sum over outermost budgets only (no parent+child double count). */
  budgeted: number;
  spent: number;
  left: number;
  count: number;
}

export function budgetTotals(progress: BudgetProgress[]): BudgetTotals {
  const outer = progress.filter((p) => !p.hasBudgetedAncestor);
  return {
    budgeted: outer.reduce((s, p) => s + p.effectiveAmount, 0),
    spent: outer.reduce((s, p) => s + p.spent, 0),
    left: outer.reduce((s, p) => s + p.left, 0),
    count: progress.length,
  };
}

/** Validation shared by both repositories (viewer, amount, duplicates). */
export function budgetWriteError(
  members: HouseholdMember[],
  budgets: CategoryBudget[],
  categories: Category[],
  input: {
    actorId: MemberId;
    category_id: string;
    member_id: MemberId | null;
    monthly_amount: number;
    /** Set when editing, so the budget does not clash with itself. */
    editingId?: string;
  }
): string | null {
  // #36: capability matrix + personal-budget scope (same rule as goals:
  // own personal budget, or owner/admin setting up a placeholder's).
  const authorError =
    actorCapabilityError(members, input.actorId, 'manage_budgets_goals') ??
    scopedRecordWriteError(members, input.actorId, input.member_id, 'budgets');
  if (authorError) return authorError;
  if (!Number.isFinite(input.monthly_amount) || input.monthly_amount <= 0) {
    return 'Enter a monthly amount above zero.';
  }
  const actor = members.find((m) => m.id === input.actorId);
  const category = categories.find((c) => c.id === input.category_id && c.is_deleted === 0);
  if (!category) return 'Choose a category.';
  // #35: budgets never reference another workspace's category/member, and
  // the duplicate check only sees this workspace's budgets.
  if (actor && category.household_id !== actor.household_id) {
    return 'That category is not in this workspace.';
  }
  budgets = actor ? budgets.filter((b) => b.household_id === actor.household_id) : budgets;
  if (category.kind !== 'expense') return 'Budgets are for spending categories.';
  if (input.member_id !== null) {
    const member = members.find(
      (m) => m.id === input.member_id && m.is_deleted === 0 && m.status === 'active'
    );
    if (!member) return 'That member is no longer in the household.';
    if (actor && member.household_id !== actor.household_id) {
      return 'That member is not in this workspace.';
    }
  }
  const duplicate = budgets.some(
    (b) =>
      b.is_deleted === 0 &&
      b.id !== input.editingId &&
      b.category_id === input.category_id &&
      b.member_id === input.member_id
  );
  if (duplicate) {
    return input.member_id === null
      ? 'A household budget already exists for this category — edit that one instead.'
      : 'A personal budget already exists for this category — edit that one instead.';
  }
  return null;
}

export interface BudgetEditFields {
  category_id: string;
  member_id: MemberId | null;
  monthly_amount: number;
  rollover: boolean;
}

export function applyBudgetUpdate(
  existing: CategoryBudget,
  fields: BudgetEditFields,
  updatedAt: string
): CategoryBudget {
  return {
    ...existing,
    category_id: fields.category_id,
    member_id: fields.member_id,
    monthly_amount: Math.abs(fields.monthly_amount),
    rollover: fields.rollover ? 1 : 0,
    // Household budgets are shared; personal budgets stay in the
    // member's own view (member_id already scopes them).
    visibility: fields.member_id === null ? 'shared' : 'private',
    updated_at: updatedAt,
  };
}

export function applyBudgetRestore(existing: CategoryBudget, updatedAt: string): CategoryBudget {
  return { ...existing, is_deleted: 0, updated_at: updatedAt };
}

/* ------------------------------------------------------------------ */
/* Monthly household review                                            */
/* ------------------------------------------------------------------ */

export interface ReviewMover {
  categoryName: string;
  thisMonth: number;
  lastMonth: number;
  delta: number;
}

export interface MonthlyReview {
  range: MonthRange;
  previousRange: MonthRange;
  income: number;
  spent: number;
  net: number;
  previousIncome: number;
  previousSpent: number;
  previousNet: number;
  /** Root categories with the biggest spend change vs last month. */
  movers: ReviewMover[];
  budgetHits: BudgetProgress[];
  budgetMisses: BudgetProgress[];
  /** Renewals paid in the month (linked payment or last_paid_at). */
  renewalsPaid: { title: string; amount: number }[];
  /** Renewals due in the 30 days after the review month ends. */
  renewalsUpcoming: { title: string; amount: number; next_due_date: string }[];
  topTrip: { tag: string; amount: number } | null;
  /** True when the month has no income or spend in this scope. */
  isEmpty: boolean;
}

function monthTotals(
  transactions: Transaction[],
  scope: FilterScope,
  range: MonthRange
): { income: number; spent: number } {
  let income = 0;
  let spent = 0;
  for (const tx of filterByScope(transactions, scope)) {
    if (tx.occurred_at < range.start || tx.occurred_at > range.end) continue;
    if (tx.type === 'income') income += tx.amount;
    else spent += tx.amount;
  }
  return { income, spent };
}

export function monthlyReview(
  transactions: Transaction[],
  renewals: RecurringRenewal[],
  budgets: CategoryBudget[],
  categories: Category[],
  scope: FilterScope,
  range: MonthRange,
  referenceDate: Date = new Date()
): MonthlyReview {
  const previousRange = shiftMonth(range, -1);
  const current = monthTotals(transactions, scope, range);
  const previous = monthTotals(transactions, scope, previousRange);
  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  const spendByRoot = (r: MonthRange) => {
    const map = new Map<string, number>();
    for (const tx of filterByScope(transactions, scope)) {
      if (tx.type !== 'expense' || tx.occurred_at < r.start || tx.occurred_at > r.end) continue;
      for (const line of categoryAmounts(tx)) {
        const root = getRootCategory(line.category_id, categoryMap);
        const key = root?.id ?? line.category_id;
        map.set(key, (map.get(key) ?? 0) + line.amount);
      }
    }
    return map;
  };
  const thisByRoot = spendByRoot(range);
  const lastByRoot = spendByRoot(previousRange);
  const movers: ReviewMover[] = [...new Set([...thisByRoot.keys(), ...lastByRoot.keys()])]
    .map((id) => ({
      categoryName: categoryMap.get(id)?.name ?? 'Other',
      thisMonth: thisByRoot.get(id) ?? 0,
      lastMonth: lastByRoot.get(id) ?? 0,
      delta: (thisByRoot.get(id) ?? 0) - (lastByRoot.get(id) ?? 0),
    }))
    .filter((m) => m.delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 3);

  const progress = budgetProgress(budgets, transactions, categories, scope, range, referenceDate);

  const scopedRenewals = filterByScope(renewals, scope);
  const paidTxRenewalIds = new Set(
    filterByScope(transactions, scope)
      .filter(
        (tx) =>
          tx.renewal_id &&
          tx.occurred_at >= range.start &&
          tx.occurred_at <= range.end
      )
      .map((tx) => tx.renewal_id as string)
  );
  const renewalsPaid = scopedRenewals
    .filter(
      (r) =>
        paidTxRenewalIds.has(r.id) ||
        (r.last_paid_at !== null && r.last_paid_at >= range.start && r.last_paid_at <= range.end)
    )
    .map((r) => ({ title: r.title, amount: r.amount }));

  const renewalsUpcoming = scopedRenewals
    .filter((r) => r.next_due_date > range.end && r.next_due_date <= addDays(range.end, 30))
    .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date))
    .map((r) => ({ title: r.title, amount: r.amount, next_due_date: r.next_due_date }));

  const tripTotals = new Map<string, number>();
  for (const tx of filterByScope(transactions, scope)) {
    if (
      tx.type === 'expense' &&
      tx.trip_tag &&
      tx.occurred_at >= range.start &&
      tx.occurred_at <= range.end
    ) {
      tripTotals.set(tx.trip_tag, (tripTotals.get(tx.trip_tag) ?? 0) + tx.amount);
    }
  }
  const topTripEntry = [...tripTotals.entries()].sort((a, b) => b[1] - a[1])[0];

  return {
    range,
    previousRange,
    income: current.income,
    spent: current.spent,
    net: current.income - current.spent,
    previousIncome: previous.income,
    previousSpent: previous.spent,
    previousNet: previous.income - previous.spent,
    movers,
    budgetHits: progress.filter((p) => p.status !== 'over'),
    budgetMisses: progress.filter((p) => p.status === 'over'),
    renewalsPaid,
    renewalsUpcoming,
    topTrip: topTripEntry ? { tag: topTripEntry[0], amount: topTripEntry[1] } : null,
    isEmpty: current.income === 0 && current.spent === 0,
  };
}

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(y, m - 1, d + days);
  return todayIsoDate(date);
}

/**
 * Shareable plain-text review. Amounts are optional so a household can
 * share the story without sharing the numbers.
 */
export function reviewShareText(
  review: MonthlyReview,
  options: { includeAmounts: boolean; currencySymbol?: string; currencyCode?: string; scopeLabel: string }
): string {
  const fmt = (v: number) =>
    formatCurrency(v, options.currencySymbol ?? '₹', options.currencyCode ?? 'INR');
  const lines: string[] = [
    `Khazanix monthly review — ${review.range.label} (${options.scopeLabel})`,
  ];
  if (review.isEmpty) {
    lines.push('Nothing logged this month yet.');
    return lines.join('\n');
  }
  if (options.includeAmounts) {
    lines.push(
      `Income ${fmt(review.income)} · Spent ${fmt(review.spent)} · Net ${fmt(review.net)}`
    );
    lines.push(
      `Last month: income ${fmt(review.previousIncome)} · spent ${fmt(review.previousSpent)} · net ${fmt(review.previousNet)}`
    );
  } else {
    lines.push(
      review.net >= 0
        ? 'We ended the month ahead.'
        : 'We spent more than came in this month.'
    );
  }
  for (const mover of review.movers) {
    const direction = mover.delta > 0 ? 'up' : 'down';
    lines.push(
      options.includeAmounts
        ? `${mover.categoryName}: ${fmt(mover.thisMonth)} (${direction} ${fmt(Math.abs(mover.delta))} vs last month)`
        : `${mover.categoryName} spending went ${direction} vs last month.`
    );
  }
  const budgetTotal = review.budgetHits.length + review.budgetMisses.length;
  if (budgetTotal > 0) {
    lines.push(
      `Budgets: ${review.budgetHits.length} of ${budgetTotal} within budget` +
        (review.budgetMisses.length > 0
          ? `; over on ${review.budgetMisses.map((p) => p.categoryName).join(', ')}`
          : '') +
        '.'
    );
  }
  if (review.renewalsPaid.length > 0) {
    lines.push(`Renewals paid: ${review.renewalsPaid.map((r) => r.title).join(', ')}.`);
  }
  if (review.renewalsUpcoming.length > 0) {
    lines.push(
      `Coming up: ${review.renewalsUpcoming.map((r) => r.title).join(', ')}.`
    );
  }
  if (review.topTrip) {
    lines.push(
      options.includeAmounts
        ? `Biggest trip/event: ${review.topTrip.tag} (${fmt(review.topTrip.amount)}).`
        : `Biggest trip/event: ${review.topTrip.tag}.`
    );
  }
  return lines.join('\n');
}

/** Monthly set-aside for renewals in a scope (for the one-picture strip). */
export function scopeMonthlyReserve(
  renewals: RecurringRenewal[],
  scope: FilterScope
): number {
  return filterByScope(renewals, scope).reduce(
    (sum, r) => sum + monthlyReserveForRenewal(r),
    0
  );
}
