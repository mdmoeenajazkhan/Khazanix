import type { FilterScope, RecurringTemplate, SplitLine, Transaction } from '../types/domain';
// Local scope check (same D2/D-7 contract as finance.filterByScope) to avoid an import cycle.
function visible<T extends { is_deleted: 0|1; visibility: string; created_by: string }>(rows: T[], scope: FilterScope): T[] {
  return rows.filter((r) => r.is_deleted === 0 && (r.visibility === 'private' ? scope === r.created_by : scope === 'combined' || r.created_by === scope));
}

/** #20 pure logic: tags, splits, recurring templates, search. */
export function normalizeTags(input: string | string[] | null | undefined): string[] {
  const parts = Array.isArray(input) ? input : (input ?? '').split(/[,\s]+/);
  const out: string[] = [];
  for (const raw of parts) {
    const tag = raw.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-');
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out.slice(0, 12);
}
export function parseTagsColumn(value: unknown): string[] {
  if (Array.isArray(value)) return normalizeTags(value as string[]);
  if (typeof value === 'string' && value.trim()) {
    try { const j = JSON.parse(value); if (Array.isArray(j)) return normalizeTags(j); } catch { return normalizeTags(value); }
  }
  return [];
}
export function parseSplitColumn(value: unknown): SplitLine[] {
  let arr: unknown = value;
  if (typeof value === 'string' && value.trim()) { try { arr = JSON.parse(value); } catch { return []; } }
  if (!Array.isArray(arr)) return [];
  return arr.filter((l): l is SplitLine => Boolean(l) && typeof l === 'object' &&
    typeof (l as SplitLine).category_id === 'string' && Number.isFinite((l as SplitLine).amount) && (l as SplitLine).amount > 0)
    .map((l) => ({ category_id: l.category_id, amount: Math.round(l.amount * 100) / 100, note: l.note ?? null }));
}
const paise = (n: number) => Math.round(n * 100);
export function splitError(total: number, lines: SplitLine[]): string | null {
  if (!lines.length) return null;
  if (lines.length < 2) return 'A split needs at least two lines.';
  if (lines.some((l) => !l.category_id || !(l.amount > 0))) return 'Every split line needs a category and an amount above 0.';
  const sum = lines.reduce((s, l) => s + paise(l.amount), 0);
  if (sum !== paise(total)) return `Split lines add up to ${(sum / 100).toFixed(2)}, not the total ${total.toFixed(2)}.`;
  return null;
}
export function isSplit(tx: Transaction): boolean { return (tx.split_lines?.length ?? 0) >= 2; }
/** Category amounts for aggregation: split lines, else the whole entry once. */
export function categoryAmounts(tx: Transaction): { category_id: string; amount: number }[] {
  return isSplit(tx) ? tx.split_lines!.map((l) => ({ category_id: l.category_id, amount: l.amount }))
    : [{ category_id: tx.category_id, amount: tx.amount }];
}
export function allTags(transactions: Transaction[], scope: FilterScope): string[] {
  const set = new Set<string>();
  for (const tx of visible(transactions, scope)) for (const t of tx.tags ?? []) set.add(t);
  return [...set].sort();
}
export interface TagTotal { tag: string; amount: number; count: number; }
/** Expense totals per tag over already scope-filtered rows. A multi-tag entry counts under each tag (labelled in UI). */
export function tagTotals(transactions: Transaction[]): TagTotal[] {
  const map = new Map<string, TagTotal>();
  for (const tx of transactions) {
    if (tx.type !== 'expense' || tx.is_deleted !== 0) continue;
    for (const tag of tx.tags ?? []) {
      const e = map.get(tag) ?? { tag, amount: 0, count: 0 };
      e.amount += tx.amount; e.count += 1; map.set(tag, e);
    }
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}
export function advanceTemplateDate(dateIso: string, frequency: 'weekly' | 'monthly'): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  if (frequency === 'weekly') {
    const dt = new Date(Date.UTC(y, m - 1, d + 7));
    return dt.toISOString().slice(0, 10);
  }
  const nm = m === 12 ? 1 : m + 1; const ny = m === 12 ? y + 1 : y;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
/** Advance past today (confirm/skip of an overdue template does not create a backlog of drafts). */
export function nextTemplateDue(template: RecurringTemplate, todayIso: string): string {
  let due = advanceTemplateDate(template.next_due_date, template.frequency);
  while (due <= todayIso) due = advanceTemplateDate(due, template.frequency);
  return due;
}
export function dueTemplates(templates: RecurringTemplate[], scope: FilterScope, todayIso: string): RecurringTemplate[] {
  return visible(templates, scope)
    .filter((t) => t.next_due_date <= todayIso)
    .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date));
}
