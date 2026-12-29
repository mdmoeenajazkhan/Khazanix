import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { BASE_IDS, buildBaseCatalog, buildSampleAccounts, buildSampleData } from '../src/db/seedData';
import type { Account, Attachment, RecurringRenewal } from '../src/types/domain';
import {
  applyAttachmentRestore,
  applyAttachmentUpdate,
  applyRenewalRestore,
  applyRenewalUpdate,
  groupRenewalsByDue,
  isImageAttachment,
  reserveProgressForRenewal,
  searchVaultItems,
} from '../src/utils/finance';
import {
  isKnownSampleAccount,
  resolveOnboardingFlag,
  sampleAccountsToPurge,
  sampleAccountsToReflag,
} from '../src/utils/onboarding';

const REF = new Date(2026, 11, 30); // 2026-12-30 local

function renewal(partial: Partial<RecurringRenewal>): RecurringRenewal {
  return {
    id: 'r1',
    household_id: 'h1',
    created_by: BASE_IDS.memberOwner,
    updated_at: '2026-01-01T00:00:00.000Z',
    is_deleted: 0,
    visibility: 'shared',
    title: 'Policy',
    category_id: 'c1',
    account_id: null,
    amount: 12000,
    frequency: 'annual',
    next_due_date: '2027-01-15',
    last_paid_at: null,
    auto_debit: 0,
    provider: null,
    policy_number: null,
    notes: null,
    is_sample: 0,
    ...partial,
  };
}

describe('UI-4 renewal grouping', () => {
  it('groups overdue / today / +30 / +31 at the boundaries, sorted by due date', () => {
    const groups = groupRenewalsByDue(
      [
        renewal({ id: 'later', next_due_date: '2027-01-30' }), // +31
        renewal({ id: 'edge', next_due_date: '2027-01-29' }), // +30
        renewal({ id: 'today', next_due_date: '2026-12-30' }),
        renewal({ id: 'over', next_due_date: '2026-12-29' }),
        renewal({ id: 'gone', next_due_date: '2026-12-01', is_deleted: 1 }),
      ],
      REF
    );
    assert.deepEqual(
      groups.map((g) => [g.key, g.renewals.map((r) => r.id)]),
      [
        ['overdue', ['over']],
        ['due_30', ['today', 'edge']],
        ['later', ['later']],
      ]
    );
  });
});

describe('UI-4 reserve progress', () => {
  it('is zero at cycle start and full on the due date', () => {
    const start = reserveProgressForRenewal(
      renewal({ next_due_date: '2027-12-30', amount: 12000 }),
      REF
    );
    assert.equal(start.setAside, 0);
    const due = reserveProgressForRenewal(renewal({ next_due_date: '2026-12-30' }), REF);
    assert.equal(due.setAside, 12000);
    assert.equal(due.fraction, 1);
  });

  it('is about half mid-cycle and capped when overdue', () => {
    const mid = reserveProgressForRenewal(
      renewal({ next_due_date: '2027-06-30', amount: 12000 }),
      REF
    );
    assert.ok(mid.fraction > 0.45 && mid.fraction < 0.55, `fraction ${mid.fraction}`);
    const overdue = reserveProgressForRenewal(
      renewal({ next_due_date: '2026-11-30', amount: 12000 }),
      REF
    );
    assert.equal(overdue.setAside, 12000);
  });

  it('scales by frequency and restarts after last payment', () => {
    const quarterly = reserveProgressForRenewal(
      renewal({ frequency: 'quarterly', amount: 3000, next_due_date: '2027-01-30' }),
      REF
    );
    // ~2 of 3 cycle months elapsed (Oct 30 → Jan 30).
    assert.ok(quarterly.fraction > 0.6 && quarterly.fraction < 0.72);
    const paid = reserveProgressForRenewal(
      renewal({ amount: 12000, next_due_date: '2027-12-30', last_paid_at: '2026-12-30' }),
      REF
    );
    assert.equal(paid.setAside, 0);
  });
});

describe('UI-4 edit metadata rules', () => {
  it('updateRenewal preserves identity and last_paid_at, refreshes updated_at', () => {
    const existing = renewal({ last_paid_at: '2026-01-15', is_sample: 1 });
    const updated = applyRenewalUpdate(
      existing,
      {
        title: '  New title ',
        category_id: 'c2',
        account_id: 'a1',
        amount: -5000,
        frequency: 'quarterly',
        next_due_date: '2027-03-01',
        auto_debit: true,
        provider: ' Acme ',
        policy_number: '',
        notes: null,
        visibility: 'private',
      },
      '2026-12-30T10:00:00.000Z'
    );
    assert.equal(updated.id, existing.id);
    assert.equal(updated.household_id, existing.household_id);
    assert.equal(updated.created_by, existing.created_by);
    assert.equal(updated.last_paid_at, '2026-01-15');
    assert.equal(updated.is_sample, 1);
    assert.equal(updated.title, 'New title');
    assert.equal(updated.amount, 5000);
    assert.equal(updated.auto_debit, 1);
    assert.equal(updated.policy_number, null);
    assert.equal(updated.updated_at, '2026-12-30T10:00:00.000Z');
    assert.equal(applyRenewalRestore({ ...existing, is_deleted: 1 }, 'x').is_deleted, 0);
  });

  it('updateAttachment preserves identity, attaches a file, restores', () => {
    const existing: Attachment = {
      id: 'v1',
      household_id: 'h1',
      created_by: BASE_IDS.memberSecond,
      updated_at: '2026-01-01T00:00:00.000Z',
      is_deleted: 0,
      visibility: 'private',
      title: 'Health policy',
      attachment_type: 'policy',
      linked_entity_type: 'renewal',
      linked_entity_id: 'r1',
      file_name: null,
      mime_type: null,
      local_file_uri: null,
      provider: 'HDFC Ergo',
      policy_number: 'MED-1',
      notes: null,
      is_sample: 1,
    };
    const updated = applyAttachmentUpdate(
      existing,
      {
        title: existing.title,
        attachment_type: 'policy',
        linked_entity_type: 'renewal',
        linked_entity_id: 'r1',
        file_name: 'policy.pdf',
        mime_type: 'application/pdf',
        local_file_uri: 'file:///vault/policy.pdf',
        provider: existing.provider,
        policy_number: existing.policy_number,
        notes: null,
        visibility: 'private',
      },
      '2026-12-30T10:00:00.000Z'
    );
    assert.equal(updated.id, 'v1');
    assert.equal(updated.created_by, BASE_IDS.memberSecond);
    assert.equal(updated.is_sample, 1);
    assert.equal(updated.local_file_uri, 'file:///vault/policy.pdf');
    assert.equal(applyAttachmentRestore({ ...existing, is_deleted: 1 }, 'x').is_deleted, 0);
    assert.equal(isImageAttachment(updated), false);
    assert.equal(
      isImageAttachment({ mime_type: 'image/jpeg', file_name: 'a.jpg', local_file_uri: 'file://a' }),
      true
    );
    assert.equal(
      isImageAttachment({ mime_type: null, file_name: 'a.png', local_file_uri: null }),
      false
    );
  });
});

describe('UI-4 vault search', () => {
  const items = buildSampleData(REF).attachments;
  it('matches title, provider and policy number, token-wise', () => {
    assert.ok(items.length > 0);
    const first = items.find((a) => a.provider && a.policy_number) ?? items[0];
    assert.ok(searchVaultItems(items, first.title.split(' ')[0]).some((a) => a.id === first.id));
    if (first.provider) {
      assert.ok(searchVaultItems(items, first.provider).some((a) => a.id === first.id));
    }
    if (first.policy_number) {
      assert.ok(searchVaultItems(items, first.policy_number).some((a) => a.id === first.id));
    }
    assert.equal(searchVaultItems(items, 'zzz-no-match').length, 0);
    assert.equal(searchVaultItems(items, '  ').length, items.length);
  });
});

describe('UI-4 onboarding + sample accounts', () => {
  it('fresh install: base catalog has no accounts; sample accounts are flagged', () => {
    const base = buildBaseCatalog('2026-12-30T00:00:00.000Z');
    assert.equal(base.accounts.length, 0);
    assert.ok(base.categories.length > 0);
    const sampleAccounts = buildSampleAccounts('2026-12-30T00:00:00.000Z');
    assert.equal(sampleAccounts.length, 4);
    assert.ok(sampleAccounts.every((a) => a.is_sample === 1));
    assert.deepEqual(buildSampleData(REF).accounts.map((a) => a.id), sampleAccounts.map((a) => a.id));
  });

  it('onboarding flag: fresh shows, existing never forced', () => {
    const empty = { accounts: [], transactions: [], recurring_renewals: [], attachments: [] };
    assert.equal(resolveOnboardingFlag(null, empty), false);
    assert.equal(resolveOnboardingFlag({ has_initialized_seed: true }, empty), true);
    assert.equal(
      resolveOnboardingFlag(null, { ...empty, accounts: buildSampleAccounts() }),
      true
    );
    assert.equal(resolveOnboardingFlag({ has_completed_onboarding: false }, empty), false);
    assert.equal(resolveOnboardingFlag({ has_completed_onboarding: true }, empty), true);
  });

  it('reflag only exact seed accounts with no user references', () => {
    const seeded = buildSampleAccounts().map((a) => ({ ...a, is_sample: 0 as const }));
    const renamed: Account = { ...seeded[0], name: 'My real bank' };
    const userAccount: Account = { ...seeded[1], id: 'user-uuid-1' };
    assert.equal(isKnownSampleAccount(seeded[0]), true);
    assert.equal(isKnownSampleAccount(renamed), false);
    assert.equal(isKnownSampleAccount(userAccount), false);

    const sample = buildSampleData(REF);
    // Sample rows referencing seed accounts do not block reflagging.
    assert.deepEqual(
      sampleAccountsToReflag({
        accounts: seeded,
        transactions: sample.transactions,
        recurring_renewals: sample.recurring_renewals,
      }).sort(),
      seeded.map((a) => a.id).sort()
    );
    // A user transaction on a seed account blocks its reflag.
    const userTx = { ...sample.transactions[0], id: 'u1', is_sample: 0 as const };
    const blocked = sampleAccountsToReflag({
      accounts: seeded,
      transactions: [userTx],
      recurring_renewals: [],
    });
    assert.ok(!blocked.includes(userTx.account_id));
    assert.equal(blocked.length, seeded.length - 1);
  });

  it('clear-sample purge includes sample accounts unless user records reference them', () => {
    const accounts = buildSampleAccounts();
    const sample = buildSampleData(REF);
    assert.deepEqual(
      sampleAccountsToPurge({
        accounts,
        transactions: sample.transactions,
        recurring_renewals: sample.recurring_renewals,
      }).sort(),
      accounts.map((a) => a.id).sort()
    );
    const userTx = { ...sample.transactions[0], id: 'u1', is_sample: 0 as const };
    const purge = sampleAccountsToPurge({
      accounts,
      transactions: [...sample.transactions, userTx],
      recurring_renewals: sample.recurring_renewals,
    });
    assert.ok(!purge.includes(userTx.account_id));
  });
});
