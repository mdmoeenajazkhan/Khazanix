import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';

import {
  darkColors,
  lightColors,
  type ThemeColors,
} from '../constants/theme';
import type { ThemePreference } from '../types/domain';
import {
  normalizeThemePreference,
  resolveThemeScheme,
  type ResolvedThemeScheme,
} from '../utils/themePreference';
import { useAppData } from './AppDataContext';

interface ThemeContextValue {
  colors: ThemeColors;
  scheme: ResolvedThemeScheme;
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Provides the resolved warm-ledger theme. The System/Light/Dark choice is a
 * device preference (never synced), persisted via the repository prefs.
 * Must be rendered inside AppDataProvider.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { prefs, updatePreferences } = useAppData();
  const systemScheme = useColorScheme();
  const preference = normalizeThemePreference(prefs.theme_preference);
  const scheme = resolveThemeScheme(preference, systemScheme);

  const setPreference = useCallback(
    async (next: ThemePreference) => {
      await updatePreferences({ theme_preference: next });
    },
    [updatePreferences]
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      colors: scheme === 'light' ? lightColors : darkColors,
      scheme,
      preference,
      setPreference,
    }),
    [scheme, preference, setPreference]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider.');
  return ctx;
}

/** Build a StyleSheet from the active colours, rebuilt only when they change. */
export function useThemedStyles<T>(factory: (colors: ThemeColors) => T): T {
  const { colors } = useTheme();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => factory(colors), [colors]);
}
