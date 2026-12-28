import * as Crypto from 'expo-crypto';

/**
 * Generates a client-side RFC 4122 v4 UUID using Expo Crypto (Expo Go compatible).
 * Never use auto-increment integers for record IDs in Khazanix.
 */
export function generateId(): string {
  return Crypto.randomUUID();
}
