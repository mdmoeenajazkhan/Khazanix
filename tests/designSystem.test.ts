import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { darkColors, lightColors, type ThemeColors } from '../src/constants/theme';
import {
  dateInputError,
  formatAmountInput,
  groupIndianDigits,
  isValidCalendarDate,
  parseAmountInput,
} from '../src/utils/input';
import {
  contrastRatio,
  normalizeThemePreference,
  resolveThemeScheme,
} from '../src/utils/themePreference';

describe('warm-ledger theme tokens (DESIGN.md §4.1)', () => {
  const foregrounds: (keyof ThemeColors)[] = [
    'text',
    'textSecondary',
    'textMuted',
    'primary',
    'income',
    'expense',
    'warning',
    'info',
    'reserve',
  ];
  const backgrounds: (keyof ThemeColors)[] = [
    'background',
    'surface',
    'card',
    'cardElevated',
  ];

  for (const [name, colors] of [
    ['dark', darkColors],
    ['light', lightColors],
  ] as const) {
    it(`${name} theme text colours pass WCAG AA (4.5:1) on every surface`, () => {
      for (const fg of foregrounds) {
        for (const bg of backgrounds) {
          const ratio = contrastRatio(colors[fg], colors[bg]);
          assert.ok(
            ratio >= 4.5,
            `${name} ${fg} (${colors[fg]}) on ${bg} (${colors[bg]}) is ${ratio.toFixed(2)}:1`
          );
        }
      }
    });

    it(`${name} theme onPrimary passes WCAG AA on primary`, () => {
      assert.ok(contrastRatio(colors.onPrimary, colors.primary) >= 4.5);
    });
  }
});

describe('theme preference resolution', () => {
  it('explicit choice wins over the OS scheme', () => {
    assert.equal(resolveThemeScheme('light', 'dark'), 'light');
    assert.equal(resolveThemeScheme('dark', 'light'), 'dark');
  });

  it('system follows the OS, defaulting to dark when unknown', () => {
    assert.equal(resolveThemeScheme('system', 'light'), 'light');
    assert.equal(resolveThemeScheme('system', 'dark'), 'dark');
    assert.equal(resolveThemeScheme('system', null), 'dark');
    assert.equal(resolveThemeScheme('system', undefined), 'dark');
  });

  it('normalises unknown persisted values to system', () => {
    assert.equal(normalizeThemePreference('light'), 'light');
    assert.equal(normalizeThemePreference('dark'), 'dark');
    assert.equal(normalizeThemePreference('system'), 'system');
    assert.equal(normalizeThemePreference('sepia'), 'system');
    assert.equal(normalizeThemePreference(undefined), 'system');
    assert.equal(normalizeThemePreference(null), 'system');
  });
});

describe('amount input Indian grouping', () => {
  it('groups digits the Indian way', () => {
    assert.equal(groupIndianDigits('999'), '999');
    assert.equal(groupIndianDigits('1000'), '1,000');
    assert.equal(groupIndianDigits('145000'), '1,45,000');
    assert.equal(groupIndianDigits('12345678'), '1,23,45,678');
  });

  it('formats while typing, keeping paise', () => {
    assert.equal(formatAmountInput(''), '');
    assert.equal(formatAmountInput('145000'), '1,45,000');
    assert.equal(formatAmountInput('1,45,000'), '1,45,000');
    assert.equal(formatAmountInput('1234.5'), '1,234.5');
    assert.equal(formatAmountInput('1234.567'), '1,234.56');
    assert.equal(formatAmountInput('₹ 500'), '500');
  });

  it('parses grouped amounts and rejects junk', () => {
    assert.equal(parseAmountInput('1,45,000'), 145000);
    assert.equal(parseAmountInput('1,234.50'), 1234.5);
    assert.ok(Number.isNaN(parseAmountInput('')));
    assert.ok(Number.isNaN(parseAmountInput('abc')));
    assert.ok(Number.isNaN(parseAmountInput('1.234')));
  });
});

describe('date input validation', () => {
  it('accepts real calendar dates', () => {
    assert.equal(isValidCalendarDate('2026-12-28'), true);
    assert.equal(isValidCalendarDate('2028-02-29'), true);
  });

  it('rejects regex-shaped impossibilities (F1)', () => {
    assert.equal(isValidCalendarDate('2026-99-99'), false);
    assert.equal(isValidCalendarDate('2026-02-30'), false);
    assert.equal(isValidCalendarDate('2027-02-29'), false);
    assert.equal(isValidCalendarDate('2026-13-01'), false);
    assert.equal(isValidCalendarDate('28-12-2026'), false);
    assert.equal(isValidCalendarDate(''), false);
  });

  it('gives inline error messages', () => {
    assert.equal(dateInputError('2026-12-28'), null);
    assert.match(dateInputError('2026-99-99') ?? '', /not a real calendar date/);
    assert.match(dateInputError('28/12/2026') ?? '', /YYYY-MM-DD/);
    assert.match(dateInputError('') ?? '', /Enter a date/);
  });
});
