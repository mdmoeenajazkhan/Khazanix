/**
 * Reads optional Supabase public environment variables without hardcoding any keys.
 * Phase 1 runs fully local-first even when both variables are unset.
 */
export interface SupabaseSyncReadiness {
  urlConfigured: boolean;
  anonKeyConfigured: boolean;
  isReady: boolean;
  urlPreview: string | null;
}

export function getSupabaseSyncReadiness(): SupabaseSyncReadiness {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';

  return {
    urlConfigured: url.length > 0,
    anonKeyConfigured: anonKey.length > 0,
    isReady: url.length > 0 && anonKey.length > 0,
    urlPreview: url ? url.replace(/^https?:\/\//, '').slice(0, 32) : null,
  };
}
