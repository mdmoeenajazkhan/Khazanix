import type {
  Account, Category, FilterScope, GoalContribution, HouseholdMember, MemberId,
  NetWorthBreakdown, NetWorthSnapshot, SavingsGoal, Transaction, WealthItem,
} from '../types/domain';
import {
  computeAccountBalances, daysUntilDate, filterByScope, formatCurrency,
  formatShortDate, parseIsoDateLocal, todayIsoDate,
} from './finance';
import { categoryAmounts, normalizeTags } from './ledger';
import { authorWriteError, canManageMembers, isPlaceholderMember } from './members';

/**
 * Goals + manual net worth + FY tax summary (#22).
 *
 * Scope model mirrors budgets (#18): `member_id = null` is household
 * (Combined scope, shared records only); a member id is personal (only
 * that member's scope, private). The two are never summed together.
 * Goal contributions are manual records — linking a ledger entry is a
 * reference only and never auto-counts it, so a SIP entry cannot be
 * counted both as spend and as a contribution by accident.
 * Net worth mixes live account balances (from the ledger in scope)
 * with manual values the user typed; manual values are labelled with
 * their as-of date and staleness. No live prices, no broker login.
 * The FY summary totals the user's own records by tag/category
 * mapping. It is a summary of records, not tax advice.
 */

export const GOAL_ICONS = [
  'flag-outline', 'home-outline', 'car-outline', 'airplane-outline',
  'school-outline', 'heart-outline', 'shield-checkmark-outline', 'gift-outline',
] as const;

export function goalsForScope(goals: SavingsGoal[], scope: FilterScope): SavingsGoal[] {
  return goals.filter((g) => g.is_deleted === 0 &&
    (scope === 'combined' ? g.member_id === null : g.member_id === scope));
}
export function wealthForScope(items: WealthItem[], scope: FilterScope): WealthItem[] {
  return items.filter((i) => i.is_deleted === 0 &&
    (scope === 'combined' ? i.member_id === null : i.member_id === scope));
}
export function snapshotsForScope(rows: NetWorthSnapshot[], scope: FilterScope): NetWorthSnapshot[] {
  return rows.filter((r) => r.is_deleted === 0 &&
    (scope === 'combined' ? r.member_id === null : r.member_id === scope))
    .sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date) || a.updated_at.localeCompare(b.updated_at));
}

/** Write guard shared by goals/wealth/snapshots: viewer read-only; personal = own member only. */
export function scopedWriteError(
  members: HouseholdMember[], actorId: MemberId, memberId: MemberId | null, noun: string
): string | null {
  const author = authorWriteError(members, actorId);
  if (author) return author;
  if (memberId !== null && memberId !== actorId) {
    // #34: a placeholder member has no login yet, so the owner/admin who
    // keeps their records may set up personal goals for them. A member
    // who uses the app keeps sole control of their personal records.
    const actor = members.find((m) => m.id === actorId);
    const target = members.find((m) => m.id === memberId && m.is_deleted === 0 && m.status === 'active');
    // #35: a personal record can never point at another workspace's member.
    if (target && actor && target.household_id !== actor.household_id) {
      return `That member is not in this workspace.`;
    }
    if (!(target && isPlaceholderMember(target) && canManageMembers(actor?.role))) {
      return `Only that member can change their personal ${noun}.`;
    }
  }
  return null;
}
export function goalWriteError(
  members: HouseholdMember[], actorId: MemberId,
  input: { name: string; target_amount: number; member_id: MemberId | null }
): string | null {
  const scoped = scopedWriteError(members, actorId, input.member_id, 'goals');
  if (scoped) return scoped;
  if (!input.name.trim()) return 'Give the goal a name.';
  if (!(input.target_amount > 0)) return 'Enter a target amount above 0.';
  return null;
}
export function wealthWriteError(
  members: HouseholdMember[], actorId: MemberId,
  input: { name: string; value: number; member_id: MemberId | null }
): string | null {
  const scoped = scopedWriteError(members, actorId, input.member_id, 'net-worth entries');
  if (scoped) return scoped;
  if (!input.name.trim()) return 'Give this entry a name.';
  if (!(input.value >= 0) || !Number.isFinite(input.value)) return 'Enter a value of 0 or more.';
  return null;
}

export type GoalPaceStatus = 'reached' | 'completed' | 'archived' | 'no_date' | 'past_date' | 'ahead' | 'on_track' | 'behind';
export interface GoalProgress {
  goal: SavingsGoal;
  saved: number;
  remaining: number;
  fraction: number;
  /** Calendar months from this month to the target month, inclusive; 0 = due now/past, null = no date. */
  monthsLeft: number | null;
  monthlyNeeded: number | null;
  status: GoalPaceStatus;
  paceLabel: string;
  contributions: GoalContribution[];
}

export function goalContributions(
  goal: SavingsGoal, contributions: GoalContribution[], scope: FilterScope
): GoalContribution[] {
  return filterByScope(contributions, scope)
    .filter((c) => c.goal_id === goal.id)
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
}

export function goalProgress(
  goal: SavingsGoal, contributions: GoalContribution[], scope: FilterScope,
  referenceDate: Date = new Date()
): GoalProgress {
  const rows = goalContributions(goal, contributions, scope);
  const saved = Math.max(0, rows.reduce((s, c) => s + c.amount, 0));
  const remaining = Math.max(0, goal.target_amount - saved);
  const fraction = goal.target_amount > 0 ? saved / goal.target_amount : 0;
  const today = todayIsoDate(referenceDate);
  let monthsLeft: number | null = null;
  let monthlyNeeded: number | null = null;
  if (goal.target_date) {
    if (remaining <= 0) { monthsLeft = 0; monthlyNeeded = 0; }
    else if (goal.target_date <= today) { monthsLeft = 0; monthlyNeeded = remaining; }
    else {
      const t = parseIsoDateLocal(goal.target_date);
      monthsLeft = (t.getFullYear() - referenceDate.getFullYear()) * 12 +
        (t.getMonth() - referenceDate.getMonth()) + 1;
      monthlyNeeded = remaining / Math.max(1, monthsLeft);
    }
  }
  let status: GoalPaceStatus;
  let paceLabel: string;
  if (goal.status === 'archived') { status = 'archived'; paceLabel = 'Archived'; }
  else if (goal.status === 'completed' || remaining <= 0) {
    status = goal.status === 'completed' ? 'completed' : 'reached';
    paceLabel = 'Goal reached — well done.';
  } else if (!goal.target_date) {
    status = 'no_date'; paceLabel = 'No target date — save at your own pace.';
  } else if (goal.target_date <= today) {
    status = 'past_date';
    paceLabel = `Target date has passed with ${formatCurrency(remaining)} still to go. Pick a new date when ready.`;
  } else {
    const start = parseIsoDateLocal(goal.started_at);
    const end = parseIsoDateLocal(goal.target_date);
    const totalMs = Math.max(1, end.getTime() - start.getTime());
    const elapsed = Math.min(1, Math.max(0, (referenceDate.getTime() - start.getTime()) / totalMs));
    if (fraction >= elapsed + 0.1) { status = 'ahead'; paceLabel = 'Ahead of pace — nice.'; }
    else if (fraction >= elapsed - 0.1) { status = 'on_track'; paceLabel = 'On track for the target date.'; }
    else { status = 'behind'; paceLabel = 'A bit behind pace — a small top-up helps.'; }
  }
  return { goal, saved, remaining, fraction, monthsLeft, monthlyNeeded, status, paceLabel, contributions: rows };
}

export function goalProgressList(
  goals: SavingsGoal[], contributions: GoalContribution[], scope: FilterScope,
  referenceDate: Date = new Date()
): GoalProgress[] {
  const rank = (g: SavingsGoal) => (g.status === 'active' ? 0 : g.status === 'completed' ? 1 : 2);
  return goalsForScope(goals, scope)
    .map((g) => goalProgress(g, contributions, scope, referenceDate))
    .sort((a, b) => rank(a.goal) - rank(b.goal) ||
      (a.goal.target_date ?? '9999').localeCompare(b.goal.target_date ?? '9999'));
}

/** Sum of monthly-needed over active dated goals in scope (joins the set-aside picture once). */
export function goalsMonthlyNeeded(rows: GoalProgress[]): number {
  return rows.filter((r) => r.goal.status === 'active' && r.monthlyNeeded !== null)
    .reduce((s, r) => s + (r.monthlyNeeded ?? 0), 0);
}

/* ---------------- Net worth ---------------- */

export interface NetWorthLine { label: string; amount: number; detail: string; }
export interface NetWorthSummary {
  assets: number; liabilities: number; netWorth: number;
  breakdown: NetWorthBreakdown;
  assetLines: NetWorthLine[]; liabilityLines: NetWorthLine[];
  manualItems: WealthItem[];
  staleCount: number;
}

export function stalenessLabel(asOfDate: string, referenceDate: Date = new Date()): string {
  const days = -daysUntilDate(asOfDate, referenceDate);
  if (days <= 0) return 'updated today';
  if (days === 1) return 'updated yesterday';
  if (days < 30) return `updated ${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `updated ${months} ${months === 1 ? 'month' : 'months'} ago`;
  const years = Math.floor(months / 12);
  return `updated ${years} ${years === 1 ? 'year' : 'years'} ago`;
}
export function isStale(asOfDate: string, referenceDate: Date = new Date()): boolean {
  return -daysUntilDate(asOfDate, referenceDate) > 90;
}

export const WEALTH_CATEGORY_LABELS: Record<WealthItem['category'], string> = {
  fd: 'Fixed deposit', ppf_epf: 'PPF / EPF', mutual_funds: 'Mutual funds',
  stocks: 'Stocks', gold: 'Gold', property: 'Property', other_asset: 'Other asset',
  home_loan: 'Home loan', car_loan: 'Car loan', personal_loan: 'Personal loan',
  card_due: 'Card due (manual)', other_liability: 'Other amount owed',
};

export function computeNetWorth(
  accounts: Account[], transactions: Transaction[], items: WealthItem[],
  scope: FilterScope, referenceDate: Date = new Date()
): NetWorthSummary {
  const balances = computeAccountBalances(accounts, transactions, scope);
  const assetLines: NetWorthLine[] = [];
  const liabilityLines: NetWorthLine[] = [];
  let accountAssets = 0; let cardLiabilities = 0;
  for (const b of balances) {
    if (b.isCreditCard) {
      if (b.amountOwed > 0) {
        cardLiabilities += b.amountOwed;
        liabilityLines.push({ label: b.account.name, amount: b.amountOwed, detail: 'Card amount owed, from your entries' });
      } else if (b.balance > 0) {
        accountAssets += b.balance;
        assetLines.push({ label: b.account.name, amount: b.balance, detail: 'Card in credit, from your entries' });
      }
    } else if (b.balance >= 0) {
      accountAssets += b.balance;
      assetLines.push({ label: b.account.name, amount: b.balance, detail: 'Account balance, from your entries' });
    } else {
      cardLiabilities += -b.balance;
      liabilityLines.push({ label: b.account.name, amount: -b.balance, detail: 'Account overdrawn, from your entries' });
    }
  }
  const manualItems = wealthForScope(items, scope)
    .sort((a, b) => b.value - a.value);
  let manualAssets = 0; let manualLiabilities = 0;
  for (const item of manualItems) {
    const line = {
      label: item.name, amount: item.value,
      detail: `${WEALTH_CATEGORY_LABELS[item.category]} · manual value, ${stalenessLabel(item.as_of_date, referenceDate)} (${formatShortDate(item.as_of_date)})`,
    };
    if (item.kind === 'asset') { manualAssets += item.value; assetLines.push(line); }
    else { manualLiabilities += item.value; liabilityLines.push(line); }
  }
  const assets = accountAssets + manualAssets;
  const liabilities = cardLiabilities + manualLiabilities;
  return {
    assets, liabilities, netWorth: assets - liabilities,
    breakdown: {
      account_assets: accountAssets, card_liabilities: cardLiabilities,
      manual_assets: manualAssets, manual_liabilities: manualLiabilities,
    },
    assetLines, liabilityLines, manualItems,
    staleCount: manualItems.filter((i) => isStale(i.as_of_date, referenceDate)).length,
  };
}

export interface SnapshotDelta { latest: NetWorthSnapshot | null; previous: NetWorthSnapshot | null; delta: number | null; }
export function snapshotDelta(rows: NetWorthSnapshot[], scope: FilterScope): SnapshotDelta {
  const scoped = snapshotsForScope(rows, scope);
  const latest = scoped[scoped.length - 1] ?? null;
  const previous = scoped[scoped.length - 2] ?? null;
  return { latest, previous, delta: latest && previous ? latest.net_worth - previous.net_worth : null };
}

/* ---------------- FY tax summary ---------------- */

export type TaxSectionKey = '80c' | '80d' | 'home_loan_principal' | 'home_loan_interest' | 'hra';
export interface TaxSection {
  key: TaxSectionKey; label: string; total: number; count: number;
  /** Information-only cap note with source year; never advice. */
  capNote: string;
  entries: { date: string; title: string; amount: number; via: string }[];
}
export interface FyTaxSummary {
  fyStartYear: number; label: string; start: string; end: string;
  sections: TaxSection[]; disclaimer: string; mappingNote: string;
}

export const TAX_DISCLAIMER =
  'This is a summary of your own records, not tax advice. Check eligibility, regime and limits for your situation, or ask a tax professional.';
export const TAX_MAPPING_NOTE =
  'How entries are counted: tags win — tag an entry tax-80c, tax-80d, tax-home-loan-principal, tax-home-loan-interest or tax-hra. Without a tag, PPF / EPF and Term Life categories count under 80C and Medical insurance under 80D (split lines by category). Rent and EMI are never guessed. Each entry counts once.';

/** Tag -> section. Tags are user-adjustable mapping (#20 tags). */
const TAG_SECTIONS: [string[], TaxSectionKey][] = [
  [['tax-home-loan-principal', 'home-loan-principal'], 'home_loan_principal'],
  [['tax-home-loan-interest', 'home-loan-interest'], 'home_loan_interest'],
  [['tax-80c', '80c'], '80c'],
  [['tax-80d', '80d'], '80d'],
  [['tax-hra', 'hra'], 'hra'],
];
/** Category-name mapping when no tax tag is present (seeded catalog names). */
const CATEGORY_SECTIONS: Record<string, TaxSectionKey> = {
  'ppf / epf': '80c',
  'term life': '80c',
  'medical': '80d',
};

const SECTION_DEFS: { key: TaxSectionKey; label: string; capNote: string }[] = [
  { key: '80c', label: '80C (PPF/EPF, term premium, ELSS…)', capNote: 'Common cap ₹1,50,000 (Income Tax Dept guidance as amended by Finance Act 2026; old regime). Home-loan principal below also counts inside this cap — do not add the two caps.' },
  { key: '80d', label: '80D (medical insurance)', capNote: 'Common cap ₹25,000 for self/family, ₹50,000 if insured is a senior citizen; parents are a separate similar limit (Finance Act 2026 guidance; old regime).' },
  { key: 'home_loan_principal', label: 'Home-loan principal repaid', capNote: 'Principal is part of the 80C cap above, not in addition to it.' },
  { key: 'home_loan_interest', label: 'Home-loan interest paid', capNote: 'Common cap ₹2,00,000 for a self-occupied home, conditions apply (Finance Act 2026 guidance; old regime).' },
  { key: 'hra', label: 'Rent paid (for HRA)', capNote: 'HRA exemption depends on salary, rent and city — this is only the rent you recorded and tagged.' },
];

export function fyStartYearOf(dateIso: string): number {
  const [y, m] = dateIso.split('-').map(Number);
  return m >= 4 ? y : y - 1;
}
export function fyLabel(startYear: number): string {
  return `FY ${startYear}–${String(startYear + 1).slice(2)}`;
}

export function fyTaxSummary(
  transactions: Transaction[], categories: Category[], scope: FilterScope,
  fyStartYear: number
): FyTaxSummary {
  const start = `${fyStartYear}-04-01`;
  const end = `${fyStartYear + 1}-03-31`;
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const sections: TaxSection[] = SECTION_DEFS.map((d) => ({ ...d, total: 0, count: 0, entries: [] }));
  const byKey = new Map(sections.map((s) => [s.key, s]));
  const add = (key: TaxSectionKey, tx: Transaction, amount: number, via: string) => {
    const s = byKey.get(key)!;
    s.total += amount; s.count += 1;
    s.entries.push({ date: tx.occurred_at, title: tx.title, amount, via });
  };
  for (const tx of filterByScope(transactions, scope)) {
    if (tx.type !== 'expense' || tx.occurred_at < start || tx.occurred_at > end) continue;
    const tags = normalizeTags(tx.tags ?? []);
    const tagHit = TAG_SECTIONS.find(([names]) => names.some((n) => tags.includes(n)));
    if (tagHit) { add(tagHit[1], tx, tx.amount, `tag ${tags.find((t) => tagHit[0].includes(t))}`); continue; }
    for (const line of categoryAmounts(tx)) {
      const name = categoryMap.get(line.category_id)?.name.trim().toLowerCase() ?? '';
      const key = CATEGORY_SECTIONS[name];
      if (key) add(key, tx, line.amount, `category ${categoryMap.get(line.category_id)?.name}`);
    }
  }
  for (const s of sections) s.entries.sort((a, b) => a.date.localeCompare(b.date));
  return {
    fyStartYear, label: fyLabel(fyStartYear), start, end, sections,
    disclaimer: TAX_DISCLAIMER, mappingNote: TAX_MAPPING_NOTE,
  };
}

export function fySummaryText(summary: FyTaxSummary, fmt: (n: number) => string): string {
  const lines = [
    `Khazanix ${summary.label} summary (${summary.start} to ${summary.end})`,
    summary.disclaimer, '',
  ];
  for (const s of summary.sections) {
    lines.push(`${s.label}: ${fmt(s.total)} (${s.count} ${s.count === 1 ? 'entry' : 'entries'})`);
    lines.push(`  ${s.capNote}`);
    for (const e of s.entries) lines.push(`  ${e.date} · ${e.title} · ${fmt(e.amount)} · via ${e.via}`);
  }
  lines.push('', summary.mappingNote);
  return lines.join('\n');
}

export function fySummaryCsv(summary: FyTaxSummary): string {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const rows: (string | number)[][] = [
    ['financial_year', 'section', 'date', 'title', 'amount', 'counted_via'],
  ];
  for (const s of summary.sections) {
    if (s.entries.length === 0) rows.push([summary.label, s.label, '', '', 0, '']);
    for (const e of s.entries) rows.push([summary.label, s.label, e.date, e.title, e.amount.toFixed(2), e.via]);
    rows.push([summary.label, `${s.label} — total`, '', '', s.total.toFixed(2), s.capNote]);
  }
  rows.push([summary.label, 'Disclaimer', '', summary.disclaimer, '', '']);
  return rows.map((r) => r.map(esc).join(',')).join('\n');
}
