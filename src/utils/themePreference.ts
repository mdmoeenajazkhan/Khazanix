import type { ThemePreference } from '../types/domain';

export type ResolvedThemeScheme = 'light' | 'dark';

/** Normalise an unknown persisted value to a valid theme preference. */
export function normalizeThemePreference(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
}

/** Resolve the effective scheme: explicit choice wins, else follow the OS. */
export function resolveThemeScheme(
  preference: ThemePreference,
  systemScheme: string | null | undefined
): ResolvedThemeScheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemScheme === 'light' ? 'light' : 'dark';
}

function relativeLuminance(hex: string): number {
  const cleaned = hex.replace('#', '');
  const channels = [0, 2, 4].map((i) => parseInt(cleaned.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #RRGGBB colours (1–21). */
export function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (lighter + 0.05) / (darker + 0.05);
}
