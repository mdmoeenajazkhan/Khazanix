import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MIGRATIONS } from '../src/db/schema';
import type { Attachment, Category, RecurringRenewal, Transaction } from '../src/types/domain';
import {
  expiringVaultItems,
  planRenewalReminders,
  renewalAuditByProvider,
  renewalPriceChange,
  reserveHealth,
} from '../src/utils/reminders';

const NOW = new Date(2026, 11, 30, 10, 0); // 2026-12-30 10:00 local

function renewal(partial: Partial<RecurringRenewal>): RecurringRenewal {
  return {
    id: 'r1',
    household_id: 'h1',
    created_by: 'm1',
    updated_at: '2026-01-01T00:00:00.000Z',
    is_deleted: 0,
    visibility: 'shared',
    title: 'Health insurance',
    category_id: 'c1',
    account_id: null,
    amount: 24000,
    frequency: 'annual',
    next_due_date: '2027-02-15',
    auto_debit: 0,
    provider: 'Acme Health',
    policy_number: 'MED-1',
    notes: null,
    last_paid_at: null,
    reminders_enabled: 1,
    is_sample: 0,
    ...partial,
  };
}

function attachment(partial: Partial<Attachment>): Attachment {
  return {
    id: 'a1',
    household_id: 'h1',
    created_by: 'm1',
    updated_at: '2026-01-01T00:00:00.000Z',
    is_deleted: 0,
    visibility: 'shared',
    title: 'Policy PDF',
    attachment_type: 'policy',
    linked_entity_type: 'renewal',
    linked_entity_id: 'r1',
    file_name: null,
    mime_type: null,
    local_file_uri: null,
    provider: null,
    policy_number: null,
    notes: null,
    expiry_date: null,
    is_sample: 0,
    ...partial,
  };
}

describe('#19 reminder planning', () => {
  it('schedules 30/7/1-day reminders at 9am when all are in the future', () => {
    const plan = planRenewalReminders([renewal({ next_due_date: '2027-02-15' })], NOW);
    assert.deepEqual(plan.map((p) => p.offsetDays), [30, 7, 1]);
    assert.equal(plan[0].fireAt.getHours(), 9);
    assert.match(plan[0].body, /Health insurance/);
  });

  it('skips offsets already past (due in 5 days keeps only the 1-day reminder)', () => {
    const plan = planRenewalReminders([renewal({ next_due_date: '2027-01-04' })], NOW);
    assert.deepEqual(plan.map((p) => p.offsetDays), [1]);
  });

  it('due tomorrow before 9am still gets the 1-day reminder; after, none', () => {
    const early = planRenewalReminders(
      [renewal({ next_due_date: '2026-12-31' })],
      new Date(2026, 11, 30, 8, 0)
    );
    assert.deepEqual(early.map((p) => p.offsetDays), [1]);
    const late = planRenewalReminders([renewal({ next_due_date: '2026-12-31' })], NOW);
    assert.equal(late.length, 0);
  });

  it('overdue gets one nudge tomorrow; opt-out and deleted get none', () => {
    const plan = planRenewalReminders(
      [
        renewal({ id: 'over', next_due_date: '2026-12-20' }),
        renewal({ id: 'off', next_due_date: '2026-12-20', reminders_enabled: 0 }),
        renewal({ id: 'gone', next_due_date: '2027-03-01', is_deleted: 1 }),
      ],
      NOW
    );
    assert.equal(plan.length, 1);
    assert.equal(plan[0].offsetDays, -1);
    assert.equal(plan[0].fireAt.getDate(), 31);
  });

  it('month-end due dates plan correctly (31 Jan due, 30d reminder 1 Jan)', () => {
    const plan = planRenewalReminders([renewal({ next_due_date: '2027-01-31' })], NOW);
    assert.deepEqual(plan.map((p) => p.offsetDays), [30, 7, 1]);
    assert.equal(plan[0].fireAt.getMonth(), 0);
    assert.equal(plan[0].fireAt.getDate(), 1);
  });

  it('private renewals never leak title, provider, policy or amount', () => {
    const plan = planRenewalReminders(
      [renewal({ visibility: 'private', next_due_date: '2027-02-15' })],
      NOW
    );
    for (const item of plan) {
      assert.doesNotMatch(item.title + item.body, /Health insurance|Acme|MED-1|24,000/);
      assert.match(item.body, /private renewal/);
    }
  });
});

describe('#19 reserve health', () => {
  it('flags due-soon renewals with more than a month of reserve still to find', () => {
    // Annual 24000 due in 16 days: plan accumulated ~11.5/12, still ~1000
    // left which is under one monthly reserve (2000) -> not behind.
    const ok = reserveHealth([renewal({ next_due_date: '2027-01-15' })], NOW);
    assert.equal(ok.behindCount, 0);
    // Started late (last paid recently): most of the amount still to find.
    const late = reserveHealth(
      [renewal({ next_due_date: '2027-01-15', last_paid_at: '2026-12-01' })],
      NOW
    );
    assert.equal(late.behindCount, 1);
    assert.ok(late.behindTotal > 2000);
  });

  it('overdue counts the full amount still to set aside', () => {
    const health = reserveHealth([renewal({ next_due_date: '2026-12-20' })], NOW);
    assert.equal(health.items[0].stillToSetAside, 24000);
    assert.equal(health.behindCount, 1);
  });

  it('far-future renewals are not behind', () => {
    const health = reserveHealth([renewal({ next_due_date: '2027-12-30' })], NOW);
    assert.equal(health.behindCount, 0);
  });
});

describe('#19 audit and price change', () => {
  const categories: Category[] = [
    {
      id: 'c1', household_id: 'h1', created_by: 'm1', updated_at: '2026-01-01T00:00:00.000Z',
      is_deleted: 0, visibility: 'shared', name: 'Insurance', parent_id: null, kind: 'expense',
      icon: 'shield', color: '#000', is_sample: 0,
    },
  ];

  it('annualises by provider with category fallback', () => {
    const audit = renewalAuditByProvider(
      [
        renewal({ id: 'a', amount: 24000, frequency: 'annual', provider: 'Acme' }),
        renewal({ id: 'b', amount: 500, frequency: 'monthly', provider: 'Acme' }),
        renewal({ id: 'c', amount: 1200, frequency: 'quarterly', provider: null }),
      ],
      categories
    );
    assert.deepEqual(
      audit.map((g) => [g.label, g.count, g.annualTotal]),
      [
        ['Acme', 2, 30000],
        ['Insurance', 1, 4800],
      ]
    );
  });

  function tx(partial: Partial<Transaction>): Transaction {
    return {
      id: 't1', household_id: 'h1', created_by: 'm1', updated_at: '2026-01-01T00:00:00.000Z',
      is_deleted: 0, visibility: 'shared', account_id: 'acc', category_id: 'c1',
      type: 'expense', amount: 24000, occurred_at: '2026-02-15', title: 'Health (Renewal)',
      notes: null, trip_tag: null, renewal_id: 'r1', is_sample: 0, ...partial,
    };
  }

  it('detects price change from linked payments only', () => {
    const change = renewalPriceChange(renewal({}), [
      tx({ id: 'old', amount: 21000, occurred_at: '2025-02-15' }),
      tx({ id: 'new', amount: 24000, occurred_at: '2026-02-15' }),
      tx({ id: 'other', amount: 999, renewal_id: 'elsewhere' }),
    ]);
    assert.deepEqual(change, { previousAmount: 21000, latestAmount: 24000, difference: 3000 });
    assert.equal(renewalPriceChange(renewal({}), []), null);
    assert.equal(renewalPriceChange(renewal({}), [tx({ amount: 24000 })]), null);
  });
});

describe('#19 vault expiry', () => {
  it('lists expired and expiring within 60 days, sorted, ignoring no-expiry', () => {
    const items = expiringVaultItems(
      [
        attachment({ id: 'later', expiry_date: '2027-06-01' }),
        attachment({ id: 'soon', expiry_date: '2027-01-20' }),
        attachment({ id: 'expired', expiry_date: '2026-12-01' }),
        attachment({ id: 'none', expiry_date: null }),
        attachment({ id: 'edge', expiry_date: '2027-02-28' }), // exactly 60 days
        attachment({ id: 'gone', expiry_date: '2027-01-01', is_deleted: 1 }),
      ],
      60,
      NOW
    );
    assert.deepEqual(items.map((i) => i.attachment.id), ['expired', 'soon', 'edge']);
  });
});

describe('#19 schema v3', () => {
  it('adds reminders_enabled and expiry_date columns', () => {
    const v3 = MIGRATIONS.find((m) => m.version === 3);
    assert.ok(v3);
    assert.match(v3.sql, /recurring_renewals ADD COLUMN reminders_enabled/);
    assert.match(v3.sql, /attachments ADD COLUMN expiry_date/);
  });
});
