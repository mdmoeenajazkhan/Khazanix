import { gcm } from '@noble/ciphers/aes.js';
import { bytesToUtf8 } from '@noble/ciphers/utils.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

import type { BackupPayload } from '../types/domain';
import { validateBackupPayload } from './sync';

/**
 * Encrypted backup envelope (#21).
 *
 * Crypto choice: Hermes (React Native) has no reliable WebCrypto
 * `crypto.subtle`, and `expo-crypto` offers hashing/random only (no AES), so
 * this uses the audited pure-JS @noble/ciphers + @noble/hashes (Expo Go
 * compatible, no native code). Random salt/nonce come from `expo-crypto`
 * in the service layer and are injected here so this module stays pure and
 * testable. No hand-rolled primitives.
 *
 * KDF: scrypt N=32768, r=8, p=1, dkLen=32 (~32 MiB, tuned so a low-end
 * Android phone derives in about a second; backup export/import is rare).
 * Cipher: AES-256-GCM with a random 96-bit nonce; the header (format,
 * version, KDF + cipher params) is bound as GCM additional data, so
 * tampering with any header field fails authentication.
 */
export const ENCRYPTED_BACKUP_FORMAT = 'khazanix-encrypted-backup';
export const ENCRYPTED_BACKUP_ENVELOPE_VERSION = 1;

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
  dkLen: number;
}

export const DEFAULT_SCRYPT_PARAMS: ScryptParams = { N: 32768, r: 8, p: 1, dkLen: 32 };

export interface EncryptedBackupEnvelope {
  format: typeof ENCRYPTED_BACKUP_FORMAT;
  envelope_version: number;
  created_at: string;
  kdf: { name: 'scrypt'; N: number; r: number; p: number; dkLen: number; salt: string };
  cipher: { name: 'aes-256-gcm'; nonce: string };
  ciphertext: string;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64[c & 63] : '=';
  }
  return out;
}

export function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
    throw new Error('This backup file looks damaged. Nothing was imported.');
  }
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const vals = [0, 1, 2, 3].map((j) => {
      const ch = clean[i + j];
      return ch === '=' ? 0 : B64.indexOf(ch);
    });
    out.push((vals[0] << 2) | (vals[1] >> 4));
    if (clean[i + 2] !== '=') out.push(((vals[1] & 15) << 4) | (vals[2] >> 2));
    if (clean[i + 3] !== '=') out.push(((vals[2] & 3) << 6) | vals[3]);
  }
  return Uint8Array.from(out);
}

function headerAad(env: Omit<EncryptedBackupEnvelope, 'ciphertext'>): Uint8Array {
  return utf8ToBytes(
    JSON.stringify({
      format: env.format,
      envelope_version: env.envelope_version,
      created_at: env.created_at,
      kdf: env.kdf,
      cipher: env.cipher,
    })
  );
}

function assertScryptParams(params: ScryptParams): void {
  const { N, r, p, dkLen } = params;
  const powerOfTwo = N > 0 && (N & (N - 1)) === 0;
  if (
    !powerOfTwo ||
    N < 1024 ||
    N > 262144 ||
    r < 1 ||
    r > 16 ||
    p < 1 ||
    p > 4 ||
    dkLen !== 32
  ) {
    throw new Error('This backup file uses unsupported protection settings. Nothing was imported.');
  }
}

export function isEncryptedBackup(input: unknown): input is EncryptedBackupEnvelope {
  return (
    !!input &&
    typeof input === 'object' &&
    (input as Record<string, unknown>).format === ENCRYPTED_BACKUP_FORMAT
  );
}

export async function encryptBackupPayload(
  payload: BackupPayload,
  password: string,
  randomBytes: (count: number) => Promise<Uint8Array> | Uint8Array,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS,
  createdAt = new Date().toISOString()
): Promise<EncryptedBackupEnvelope> {
  if (!password) throw new Error('Choose a password for this backup.');
  assertScryptParams(params);
  const salt = await randomBytes(16);
  const nonce = await randomBytes(12);
  const header: Omit<EncryptedBackupEnvelope, 'ciphertext'> = {
    format: ENCRYPTED_BACKUP_FORMAT,
    envelope_version: ENCRYPTED_BACKUP_ENVELOPE_VERSION,
    created_at: createdAt,
    kdf: { name: 'scrypt', ...params, salt: bytesToBase64(salt) },
    cipher: { name: 'aes-256-gcm', nonce: bytesToBase64(nonce) },
  };
  const key = await scryptAsync(utf8ToBytes(password), salt, params);
  try {
    const ciphertext = gcm(key, nonce, headerAad(header)).encrypt(
      utf8ToBytes(JSON.stringify(payload))
    );
    return { ...header, ciphertext: bytesToBase64(ciphertext) };
  } finally {
    key.fill(0);
  }
}

export async function decryptBackupEnvelope(
  input: unknown,
  password: string
): Promise<BackupPayload> {
  if (!isEncryptedBackup(input)) {
    throw new Error('This is not an encrypted Khazanix backup. Nothing was imported.');
  }
  const env = input as EncryptedBackupEnvelope;
  if (env.envelope_version !== ENCRYPTED_BACKUP_ENVELOPE_VERSION) {
    throw new Error(
      `This backup uses a newer protection format (v${env.envelope_version}). Update Khazanix to open it. Nothing was imported.`
    );
  }
  if (env.kdf?.name !== 'scrypt' || env.cipher?.name !== 'aes-256-gcm') {
    throw new Error('This backup file uses unsupported protection settings. Nothing was imported.');
  }
  assertScryptParams(env.kdf);
  let salt: Uint8Array;
  let nonce: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    salt = base64ToBytes(env.kdf.salt);
    nonce = base64ToBytes(env.cipher.nonce);
    ciphertext = base64ToBytes(env.ciphertext);
  } catch {
    throw new Error('This backup file looks damaged. Nothing was imported.');
  }
  if (salt.length < 8 || nonce.length !== 12 || ciphertext.length < 17) {
    throw new Error('This backup file looks damaged. Nothing was imported.');
  }
  const key = await scryptAsync(utf8ToBytes(password), salt, {
    N: env.kdf.N,
    r: env.kdf.r,
    p: env.kdf.p,
    dkLen: env.kdf.dkLen,
  });
  let plaintext: Uint8Array;
  try {
    const { ciphertext: _ignored, ...header } = env;
    plaintext = gcm(key, nonce, headerAad(header)).decrypt(ciphertext);
  } catch {
    throw new Error(
      'Could not open this backup. The password may be wrong, or the file may be damaged. Nothing was imported.'
    );
  } finally {
    key.fill(0);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytesToUtf8(plaintext));
  } catch {
    throw new Error('This backup file looks damaged. Nothing was imported.');
  }
  return validateBackupPayload(parsed);
}

/** Plain-language strength hint (no shaming, no blocking beyond empty). */
export function passwordHint(password: string): string {
  if (!password) return 'Use a phrase only you would know. There is no way to recover it.';
  if (password.length < 8) return 'A longer phrase is stronger — a few words you will remember.';
  if (password.length < 12) return 'Good start. Adding another word makes it much stronger.';
  return 'Strong length. Store it in your password manager if you use one.';
}

export interface LastBackupStatus {
  state: 'never' | 'fresh' | 'stale';
  days: number | null;
  label: string;
}

export function lastBackupStatus(
  lastBackupAt: string | null | undefined,
  now = new Date()
): LastBackupStatus {
  if (!lastBackupAt || Number.isNaN(Date.parse(lastBackupAt))) {
    return { state: 'never', days: null, label: 'No backup exported yet on this device.' };
  }
  const days = Math.max(
    0,
    Math.floor((now.getTime() - Date.parse(lastBackupAt)) / (24 * 60 * 60 * 1000))
  );
  const when =
    days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  if (days > 30) {
    return {
      state: 'stale',
      days,
      label: `Last backup was ${when}. Time for a fresh one?`,
    };
  }
  return { state: 'fresh', days, label: `Last backup exported ${when}.` };
}

/** Record counts for the import report (active rows per table). */
export function backupRecordCounts(payload: BackupPayload): { total: number; summary: string } {
  const t = payload.tables;
  const active = (rows: { is_deleted: 0 | 1 }[]) =>
    (rows ?? []).filter((r) => r.is_deleted === 0).length;
  const parts: [string, number][] = [
    ['entries', active(t.transactions)],
    ['accounts', active(t.accounts)],
    ['renewals', active(t.recurring_renewals)],
    ['vault items', active(t.attachments)],
    ['budgets', active(t.category_budgets ?? [])],
    ['recurring templates', active(t.recurring_templates ?? [])],
    ['goals', active(t.savings_goals ?? [])],
    ['net-worth entries', active(t.wealth_items ?? [])],
  ];
  const total = parts.reduce((sum, [, n]) => sum + n, 0);
  return {
    total,
    summary: parts
      .filter(([, n]) => n > 0)
      .map(([label, n]) => `${n} ${label}`)
      .join(', '),
  };
}
