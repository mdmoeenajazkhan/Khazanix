import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildBaseCatalog } from '../src/db/seedData';
import {
  applyCategoryRule,
  dedupeKey,
  learnCategoryRule,
  markDuplicates,
  parseBankMessage,
  parseCsvRows,
  parseImportAmount,
  parseImportCsv,
  parseImportDate,
} from '../src/utils/capture';

const categories = buildBaseCatalog('2026-12-01T00:00:00.000Z').categories;
const catId = (name: string) => categories.find((c) => c.name === name)?.id;

describe('paste bank/UPI message parser (#17)', () => {
  it('parses HDFC-style UPI debit, ignoring the balance figure', () => {
    const parsed = parseBankMessage(
      'Rs.450.00 debited from a/c **4821 on 12-12-26 to VPA swiggy@okhdfcbank. UPI Ref 634512345678. Avl Bal Rs.85,000.00'
    );
    assert.equal(parsed?.type, 'expense');
    assert.equal(parsed?.amount, 450);
    assert.match(parsed?.title ?? '', /swiggy/i);
    assert.equal(parsed?.account_last4, '4821');
    assert.equal(parsed?.occurred_at, '2026-12-12');
  });

  it('parses SBI-style credit and salary credit', () => {
    const credit = parseBankMessage(
      'Dear Customer, Rs 1,45,000.00 credited to your A/c XX9021 on 01/12/2026 towards SALARY. Avl Bal Rs 2,00,000'
    );
    assert.equal(credit?.type, 'income');
    assert.equal(credit?.amount, 145000);
    assert.equal(credit?.title, 'Salary');
    assert.equal(credit?.account_last4, '9021');
  });

  it('parses ICICI card spend and Axis UPI sent', () => {
    const card = parseBankMessage(
      'INR 2,499.00 spent on ICICI Bank Card XX9042 at AMAZON on 05-Dec-2026. Avl limit INR 90,000'
    );
    assert.equal(card?.type, 'expense');
    assert.equal(card?.amount, 2499);
    assert.match(card?.title ?? '', /amazon/i);
    assert.equal(card?.occurred_at, '2026-12-05');

    const sent = parseBankMessage(
      'Rs 700 sent via UPI to Ramesh Kumar on 03/12/2026. Ref no 512345678901. -Axis Bank'
    );
    assert.equal(sent?.type, 'expense');
    assert.match(sent?.title ?? '', /Ramesh/);
  });

  it('never parses OTP, failed, declined or balance-only messages', () => {
    assert.equal(
      parseBankMessage('123456 is your OTP for Rs.5,000 transaction. Do not share it with anyone.'),
      null
    );
    assert.equal(
      parseBankMessage('Your UPI payment of Rs.450 to swiggy@okhdfc failed. No money was debited.'),
      null
    );
    assert.equal(
      parseBankMessage('Transaction declined: Rs.2,000 on card XX9042 due to insufficient funds.'),
      null
    );
    assert.equal(parseBankMessage('Avl Bal in a/c XX4821 is Rs.85,000.00 as on 12-12-26.'), null);
    assert.equal(parseBankMessage('hello there'), null);
  });
});

describe('import date/amount parsing', () => {
  it('parses Indian date shapes and rejects impossible dates', () => {
    assert.equal(parseImportDate('05/12/2026'), '2026-12-05');
    assert.equal(parseImportDate('5-Dec-26'), '2026-12-05');
    assert.equal(parseImportDate('2026-12-05'), '2026-12-05');
    assert.equal(parseImportDate('31/02/2026'), null);
  });

  it('parses ₹, comma, Dr/Cr and parenthesised amounts', () => {
    assert.equal(parseImportAmount('₹1,45,000.50'), 145000.5);
    assert.equal(parseImportAmount('1,000 Dr'), -1000);
    assert.equal(parseImportAmount('2,500 Cr'), 2500);
    assert.equal(parseImportAmount('(250.00)'), -250);
    assert.equal(parseImportAmount(''), null);
    assert.equal(parseImportAmount('abc'), null);
  });

  it('parses quoted CSV fields with commas', () => {
    const rows = parseCsvRows('Date,Description,Amount\n05/12/2026,"Dinner, with family",-1200\n');
    assert.equal(rows[1][1], 'Dinner, with family');
  });
});

describe('CSV import shapes', () => {
  it('parses HDFC-style statement with preamble rows', () => {
    const csv = [
      'HDFC Bank Statement',
      'Account No: 1234',
      'Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance',
      '05/12/2026,UPI-SWIGGY,450.00,,85000.00',
      '01/12/2026,SALARY ACME,,145000.00,85450.00',
      'bad,row,here,,',
    ].join('\n');
    const result = parseImportCsv(csv, categories, []);
    assert.equal(result.source, 'bank');
    assert.equal(result.rows.length, 2);
    assert.equal(result.rows[0].type, 'expense');
    assert.equal(result.rows[1].type, 'income');
    assert.equal(result.failed, 1);
  });

  it('parses Money Manager export with category/subcategory', () => {
    const csv = [
      'Date,Account,Category,Subcategory,Note,Amount,Income/Expense',
      '05/12/2026,HDFC,Food & Dining,Dining Out,Team lunch,1200,Expense',
      '01/12/2026,HDFC,Income,Salary,December,145000,Income',
    ].join('\n');
    const result = parseImportCsv(csv, categories, []);
    assert.equal(result.source, 'money-manager');
    assert.equal(result.rows[0].category_id, catId('Dining Out'));
    assert.equal(result.rows[0].account_name, 'HDFC');
    assert.equal(result.rows[1].type, 'income');
  });

  it('parses Ivy Wallet export with signed amounts', () => {
    const csv = [
      'Date,Title,Category,Account,Amount,Type',
      '2026-12-05,Groceries run,Groceries,Wallet,-2300,Expense',
      '2026-12-01,Salary,Salary,Bank,145000,Income',
    ].join('\n');
    const result = parseImportCsv(csv, categories, []);
    assert.equal(result.source, 'ivy');
    assert.equal(result.rows[0].amount, 2300);
    assert.equal(result.rows[0].category_id, catId('Groceries'));
  });

  it('returns no rows for a file without a recognisable header', () => {
    const result = parseImportCsv('just,some,text\n1,2,3', categories, []);
    assert.equal(result.rows.length, 0);
  });
});

describe('dedupe and category rules', () => {
  it('re-importing the same rows flags every row duplicate', () => {
    const csv = 'Date,Narration,Debit,Credit\n05/12/2026,UPI SWIGGY,450,\n06/12/2026,UPI SWIGGY,450,';
    const first = parseImportCsv(csv, categories, []).rows;
    const existing = first.map((r) => ({
      occurred_at: r.occurred_at, type: r.type, amount: r.amount, title: r.title, is_deleted: 0 as const,
    }));
    const second = markDuplicates(parseImportCsv(csv, categories, []).rows, existing);
    assert.ok(second.every((r) => r.duplicate && !r.include));
    // Same amount/title on a different date is not a duplicate.
    assert.notEqual(dedupeKey(first[0]), dedupeKey(first[1]));
  });

  it('flags repeats inside one file', () => {
    const csv = 'Date,Narration,Debit,Credit\n05/12/2026,UPI SWIGGY,450,\n05/12/2026,UPI SWIGGY,450,';
    const rows = markDuplicates(parseImportCsv(csv, categories, []).rows, []);
    assert.equal(rows[0].duplicate, false);
    assert.equal(rows[1].duplicate, true);
  });

  it('learns and applies category rules, newest wins', () => {
    const dining = catId('Dining Out')!;
    const delivery = catId('Food Delivery')!;
    let rules = learnCategoryRule([], 'UPI SWIGGY ORDER', dining);
    assert.equal(applyCategoryRule('UPI swiggy order 123', rules, categories, 'expense'), dining);
    rules = learnCategoryRule(rules, 'UPI SWIGGY ORDER', delivery);
    assert.equal(applyCategoryRule('UPI swiggy order', rules, categories, 'expense'), delivery);
    assert.equal(rules.length, 1);
    // A rule never applies across income/expense kinds.
    assert.equal(applyCategoryRule('UPI swiggy order', rules, categories, 'income'), null);
  });
});
