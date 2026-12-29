/**
 * Warm-ledger design tokens (docs/DESIGN.md §4.1–4.3, decision D1: gold/emerald).
 * Light values for textMuted / primary / expense were darkened from the DESIGN.md
 * starting table so every text/background pair passes WCAG AA (4.5:1);
 * see tests/designSystem.test.ts, which pins the contrast pairs.
 */
export interface ThemeColors {
  background: string;
  surface: string;
  card: string;
  cardElevated: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primaryDark: string;
  onPrimary: string;
  primarySoft: string;
  income: string;
  incomeSoft: string;
  expense: string;
  expenseSoft: string;
  warning: string;
  warningSoft: string;
  info: string;
  infoSoft: string;
  reserve: string;
  reserveSoft: string;
  purple: string;
  purpleSoft: string;
  danger: string;
  white: string;
  black: string;
  overlay: string;
}

export const darkColors: ThemeColors = {
  background: '#0C1210',
  surface: '#131B18',
  card: '#18221E',
  cardElevated: '#1F2B25',
  border: '#26332D',
  borderStrong: '#3A4A41',
  text: '#F5F1E6',
  textSecondary: '#C9C2B2',
  textMuted: '#9AA79E',
  primary: '#E3B341',
  primaryDark: '#C9972B',
  onPrimary: '#1A1405',
  primarySoft: 'rgba(227, 179, 65, 0.14)',
  income: '#3ECF8E',
  incomeSoft: 'rgba(62, 207, 142, 0.14)',
  expense: '#F97066',
  expenseSoft: 'rgba(249, 112, 102, 0.14)',
  warning: '#F5B544',
  warningSoft: 'rgba(245, 181, 68, 0.16)',
  info: '#2DD4BF',
  infoSoft: 'rgba(45, 212, 191, 0.14)',
  reserve: '#B79CFF',
  reserveSoft: 'rgba(183, 156, 255, 0.16)',
  purple: '#B79CFF',
  purpleSoft: 'rgba(183, 156, 255, 0.16)',
  danger: '#F97066',
  white: '#FFFFFF',
  black: '#000000',
  overlay: 'rgba(4, 8, 6, 0.72)',
};

export const lightColors: ThemeColors = {
  background: '#FAF7F0',
  surface: '#FFFFFF',
  card: '#FFFFFF',
  cardElevated: '#F3EEE2',
  border: '#E7DFCE',
  borderStrong: '#CFC2A4',
  text: '#17211B',
  textSecondary: '#44534A',
  textMuted: '#5F6F64',
  primary: '#96600F',
  primaryDark: '#7C520A',
  onPrimary: '#FFFFFF',
  primarySoft: 'rgba(150, 96, 15, 0.12)',
  income: '#067647',
  incomeSoft: 'rgba(6, 118, 71, 0.12)',
  expense: '#B42318',
  expenseSoft: 'rgba(180, 35, 24, 0.10)',
  warning: '#B54708',
  warningSoft: 'rgba(181, 71, 8, 0.12)',
  info: '#0E7490',
  infoSoft: 'rgba(14, 116, 144, 0.12)',
  reserve: '#6941C6',
  reserveSoft: 'rgba(105, 65, 198, 0.12)',
  purple: '#6941C6',
  purpleSoft: 'rgba(105, 65, 198, 0.12)',
  danger: '#B42318',
  white: '#FFFFFF',
  black: '#000000',
  overlay: 'rgba(23, 33, 27, 0.55)',
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 } as const;
/** 11px is retired for essential content (DESIGN.md §4.2); xs is the 12px floor. */
export const fontSize = { xs: 12, sm: 13, md: 15, lg: 18, xl: 24, xxl: 34 } as const;

export const typography = {
  display: { fontSize: 34, lineHeight: 40, fontWeight: '800' },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '800' },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
} as const;

export const MIN_TOUCH_TARGET = 44;
export const CONTENT_MAX_WIDTH = 640;

/** @deprecated Use useTheme(); static dark fallback for non-UI modules only. */
export const theme = { colors: darkColors, spacing, radius, fontSize } as const;
