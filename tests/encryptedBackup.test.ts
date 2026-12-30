import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildBaseCatalog } from '../src/db/seedData';
import {
  backupRecordCounts,
  base64ToBytes,
  bytesToBase64,
  decryptBackupEnvelope,
  encryptBackupPayload,
  isEncryptedBackup,
  lastBackupStatus,
  passwordHint,
  type ScryptParams,
} from '../src/utils/encryptedBackup';
import { buildBackupPayload, validateBackupPayload } from '../src/utils/sync';

// Fast KDF for tests only; production default stays N=32768.
const TEST_PARAMS: ScryptParams = { N: 1024, r: 8, p: 1, dkLen: 32 };
let counter = 0;
const fakeRandom = (count: number) =>
  Uint8Array.from({ length: count }, () => (counter = (counter + 37) % 251));

describe('encrypted backup (#21)', () => {
  const payload = buildBackupPayload(
    {
      ...buildBaseCatalog(),
      transactions: [],
      recurring_renewals: [],
      attachments: [],
      category_budgets: [],
      recurring_templates: [],
      savings_goals: [],
      goal_contributions: [],
      wealth_items: [],
      net_worth_snapshots: [],
    },
    '0.2.0'
  );

  it('round-trips encrypt -> decrypt with the right password', async () => {
    const env = await encryptBackupPayload(payload, 'correct horse phrase', fakeRandom, TEST_PARAMS);
    assert.equal(isEncryptedBackup(env), true);
    assert.equal(env.kdf.name, 'scrypt');
    assert.equal(env.cipher.name, 'aes-256-gcm');
    assert.ok(!JSON.stringify(env).includes('local-household'));
    const opened = await decryptBackupEnvelope(env, 'correct horse phrase');
    assert.deepEqual(opened.tables.households, payload.tables.households);
    assert.equal(opened.schema_version, payload.schema_version);
  });

  it('rejects a wrong password with a plain error', async () => {
    const env = await encryptBackupPayload(payload, 'right phrase here', fakeRandom, TEST_PARAMS);
    await assert.rejects(decryptBackupEnvelope(env, 'wrong phrase'), /password may be wrong/);
  });

  it('detects tampering in ciphertext and header', async () => {
    const env = await encryptBackupPayload(payload, 'tamper phrase', fakeRandom, TEST_PARAMS);
    const bytes = base64ToBytes(env.ciphertext);
    bytes[0] ^= 1;
    await assert.rejects(
      decryptBackupEnvelope({ ...env, ciphertext: bytesToBase64(bytes) }, 'tamper phrase'),
      /Nothing was imported/
    );
    await assert.rejects(
      decryptBackupEnvelope({ ...env, created_at: '2020-01-01T00:00:00.000Z' }, 'tamper phrase'),
      /Nothing was imported/
    );
    const salt = base64ToBytes(env.kdf.salt);
    salt[0] ^= 1;
    await assert.rejects(
      decryptBackupEnvelope(
        { ...env, kdf: { ...env.kdf, salt: bytesToBase64(salt) } },
        'tamper phrase'
      ),
      /Nothing was imported/
    );
  });

  it('rejects unknown envelope versions and absurd KDF params', async () => {
    const env = await encryptBackupPayload(payload, 'version phrase', fakeRandom, TEST_PARAMS);
    await assert.rejects(
      decryptBackupEnvelope({ ...env, envelope_version: 99 }, 'version phrase'),
      /newer protection format/
    );
    await assert.rejects(
      decryptBackupEnvelope({ ...env, kdf: { ...env.kdf, N: 2 ** 30 } }, 'version phrase'),
      /unsupported protection/
    );
    await assert.rejects(
      decryptBackupEnvelope({ ...env, kdf: { ...env.kdf, N: 1000 } }, 'version phrase'),
      /unsupported protection/
    );
  });

  it('old unencrypted backups still validate (plain import path)', () => {
    const plain = JSON.parse(JSON.stringify(payload)) as unknown;
    assert.equal(isEncryptedBackup(plain), false);
    assert.equal(validateBackupPayload(plain).schema_version, payload.schema_version);
  });

  it('base64 codec round-trips all lengths', () => {
    for (const len of [1, 2, 3, 12, 16, 100]) {
      const bytes = fakeRandom(len);
      assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
    }
    assert.throws(() => base64ToBytes('not!!base64'), /damaged/);
  });

  it('last-backup age: never, fresh, stale', () => {
    const now = new Date('2026-12-30T10:00:00.000Z');
    assert.equal(lastBackupStatus(null, now).state, 'never');
    assert.equal(lastBackupStatus('2026-12-29T10:00:00.000Z', now).label, 'Last backup exported yesterday.');
    assert.equal(lastBackupStatus('2026-11-01T10:00:00.000Z', now).state, 'stale');
    assert.match(lastBackupStatus('2026-11-01T10:00:00.000Z', now).label, /59 days ago/);
  });

  it('password hint and record counts are plain and honest', () => {
    assert.match(passwordHint(''), /no way to recover/);
    assert.match(passwordHint('short'), /longer phrase/);
    assert.match(passwordHint('a long enough phrase'), /Strong length/);
    const counts = backupRecordCounts(payload);
    assert.equal(counts.total, 0);
    assert.equal(counts.summary, '');
  });
});
