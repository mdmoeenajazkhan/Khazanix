import type { Attachment, Category, RecurringRenewal, Transaction } from '../types/domain';
import {
  addDaysIsoDate,
  annualEquivalentForRenewal,
  daysUntilDate,
  formatCurrency,
  formatShortDate,
  getCategoryDisplayName,
  monthlyReserveForRenewal,
  parseIsoDateLocal,
  reserveProgressForRenewal,
} from './finance';

/**
 * Renewal reminders, reserve health, audit and vault expiry (#19).
 * Pure logic only — scheduling lives in src/services/reminderService.ts.
 * Notifications are local (on-device); there is no push server.
 */

export const REMINDER_OFFSET_DAYS = [30, 7, 1] as const;
export const REMINDER_HOUR = 9;

export interface PlannedReminder {
  /** Stable identifier so rescheduling replaces, never duplicates. */
  identifier: string;
  renewalId: string;
  /** Days before due date; -1 means the overdue nudge. */
  offsetDays: number;
  fireAt: Date;
  title: string;
  body: string;
}

function fireDateFor(isoDate: string): Date {
  const d = parseIsoDateLocal(isoDate);
  d.setHours(REMINDER_HOUR, 0, 0, 0);
  return d;
}

/**
 * Plans future local reminders for active, opted-in renewals.
 * Private renewals never leak title/provider/amount into notification
 * text (lock screens are visible to anyone holding the phone).
 * Overdue renewals get one nudge tomorrow 9am until marked paid.
 */
export function planRenewalReminders(
  renewals: RecurringRenewal[],
  now: Date = new Date(),
  currencySymbol = '₹',
  currencyCode = 'INR'
): PlannedReminder[] {
  const planned: PlannedReminder[] = [];
  for (const renewal of renewals) {
    if (renewal.is_deleted === 1 || renewal.reminders_enabled === 0) continue;
    const days = daysUntilDate(renewal.next_due_date, now);
    const isPrivate = renewal.visibility === 'private';
    const name = isPrivate ? 'A private renewal' : renewal.title;
    if (days < 0) {
      const fireAt = fireDateFor(addDaysIsoDate(now, 1));
      planned.push({
        identifier: `khazanix-renewal-${renewal.id}-overdue`,
        renewalId: renewal.id,
        offsetDays: -1,
        fireAt,
        title: 'Renewal overdue',
        body: isPrivate
          ? `${name} is overdue. Open Khazanix to review it.`
          : `${name} was due ${formatShortDate(renewal.next_due_date)} (${formatCurrency(renewal.amount, currencySymbol, currencyCode)}). Mark it paid or update the date.`,
      });
      continue;
    }
    for (const offset of REMINDER_OFFSET_DAYS) {
      const fireAt = fireDateFor(addDaysIsoDate(renewal.next_due_date, -offset));
      if (fireAt.getTime() <= now.getTime()) continue;
      planned.push({
        identifier: `khazanix-renewal-${renewal.id}-${offset}d`,
        renewalId: renewal.id,
        offsetDays: offset,
        fireAt,
        title: offset === 1 ? 'Renewal due tomorrow' : `Renewal due in ${offset} days`,
        body: isPrivate
          ? `${name} is due ${formatShortDate(renewal.next_due_date)}. Open Khazanix to review it.`
          : `${name} · ${formatCurrency(renewal.amount, currencySymbol, currencyCode)} due ${formatShortDate(renewal.next_due_date)}.`,
      });
    }
  }
  return planned.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
}

export interface ReserveHealthItem {
  renewal: RecurringRenewal;
  daysUntilDue: number;
  /** Planned set-aside accumulated by today (elapsed share of cycle). */
  expectedSetAside: number;
  /** Still to find before the due date beyond the plan so far. */
  stillToSetAside: number;
  /** Due within 30 days (or overdue) with more than a month's reserve left. */
  behind: boolean;
}

export interface ReserveHealth {
  items: ReserveHealthItem[];
  totalStillToSetAside: number;
  behindCount: number;
  behindTotal: number;
}

/**
 * Reserve health for scope-filtered renewals (caller applies filterByScope).
 * Khazanix does not track a separate savings pot, so "actual progress" is
 * the planned set-aside accumulated by today; stillToSetAside is what must
 * still be found before the due date. Overdue = full amount still needed.
 */
export function reserveHealth(
  renewals: RecurringRenewal[],
  now: Date = new Date()
): ReserveHealth {
  const items: ReserveHealthItem[] = renewals
    .filter((r) => r.is_deleted === 0)
    .map((renewal) => {
      const days = daysUntilDate(renewal.next_due_date, now);
      const progress = reserveProgressForRenewal(renewal, now);
      const expected = days < 0 ? 0 : progress.setAside;
      const still = Math.max(0, renewal.amount - expected);
      const behind = days <= 30 && still > monthlyReserveForRenewal(renewal) + 0.5;
      return {
        renewal,
        daysUntilDue: days,
        expectedSetAside: expected,
        stillToSetAside: still,
        behind,
      };
    })
    .sort((a, b) => a.daysUntilDue - b.daysUntilDue);
  const behindItems = items.filter((i) => i.behind);
  return {
    items,
    totalStillToSetAside: items.reduce((s, i) => s + i.stillToSetAside, 0),
    behindCount: behindItems.length,
    behindTotal: behindItems.reduce((s, i) => s + i.stillToSetAside, 0),
  };
}

export interface AuditGroup {
  label: string;
  count: number;
  annualTotal: number;
}

/** Annualised renewal cost grouped by provider, falling back to category. */
export function renewalAuditByProvider(
  renewals: RecurringRenewal[],
  categories: Category[]
): AuditGroup[] {
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const groups = new Map<string, AuditGroup>();
  for (const renewal of renewals) {
    if (renewal.is_deleted === 1) continue;
    const label =
      renewal.provider?.trim() || getCategoryDisplayName(renewal.category_id, categoryMap);
    const existing = groups.get(label) ?? { label, count: 0, annualTotal: 0 };
    existing.count += 1;
    existing.annualTotal += annualEquivalentForRenewal(renewal.amount, renewal.frequency);
    groups.set(label, existing);
  }
  return [...groups.values()].sort((a, b) => b.annualTotal - a.annualTotal);
}

export interface PriceChange {
  previousAmount: number;
  latestAmount: number;
  difference: number;
}

/**
 * Price change from linked Mark-as-Paid transactions only — no invented
 * history. Compares the two most recent payments, or the latest payment
 * against the renewal's current amount when only one exists.
 */
export function renewalPriceChange(
  renewal: RecurringRenewal,
  transactions: Transaction[]
): PriceChange | null {
  const paid = transactions
    .filter((t) => t.is_deleted === 0 && t.renewal_id === renewal.id && t.type === 'expense')
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  if (paid.length === 0) return null;
  const latest = paid[paid.length - 1].amount;
  const previous = paid.length > 1 ? paid[paid.length - 2].amount : renewal.amount;
  if (Math.abs(latest - previous) < 0.5) return null;
  return { previousAmount: previous, latestAmount: latest, difference: latest - previous };
}

export interface ExpiringItem {
  attachment: Attachment;
  daysUntilExpiry: number;
}

/** Vault items expiring within `withinDays` (including already expired). */
export function expiringVaultItems(
  attachments: Attachment[],
  withinDays = 60,
  now: Date = new Date()
): ExpiringItem[] {
  return attachments
    .filter((a) => a.is_deleted === 0 && a.expiry_date)
    .map((attachment) => ({
      attachment,
      daysUntilExpiry: daysUntilDate(attachment.expiry_date as string, now),
    }))
    .filter((item) => item.daysUntilExpiry <= withinDays)
    .sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry);
}
