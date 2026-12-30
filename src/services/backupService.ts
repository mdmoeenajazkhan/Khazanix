import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import type { BackupPayload, DatabaseSnapshot } from '../types/domain';
import {
  buildBackupPayload,
  serializeTransactionsToCsv,
  validateBackupPayload,
} from '../utils/sync';
import {
  decryptBackupEnvelope,
  encryptBackupPayload,
  isEncryptedBackup,
  type EncryptedBackupEnvelope,
} from '../utils/encryptedBackup';

function fileDateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

async function writeAndShareTextFile(
  fileName: string,
  content: string,
  mimeType: string,
  dialogTitle: string
): Promise<{ fileName: string; shared: boolean }> {
  if (Platform.OS === 'web') {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') {
      throw new Error('File export is not supported in this environment.');
    }
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return { fileName, shared: true };
  }

  const file = new File(Paths.cache, fileName);
  file.create({ overwrite: true });
  await file.write(content);

  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    await Sharing.shareAsync(file.uri, {
      mimeType,
      dialogTitle,
      UTI: mimeType === 'application/json' ? 'public.json' : 'public.comma-separated-values-text',
    });
    return { fileName, shared: true };
  }
  return { fileName, shared: false };
}

export async function exportJsonBackup(
  snapshot: DatabaseSnapshot,
  appVersion = '0.2.0',
  scope: 'all' | 'workspace' = 'all',
  workspaceId?: string
): Promise<{ fileName: string; shared: boolean }> {
  const payload = buildBackupPayload(snapshot, appVersion, workspaceId, scope);
  const fileName = `khazanix-backup-${fileDateStamp()}.json`;
  const json = JSON.stringify(payload, null, 2);
  return writeAndShareTextFile(fileName, json, 'application/json', 'Export Khazanix Backup (JSON)');
}

/** CSV export is always the active workspace only (scoped snapshot). */
export async function exportTransactionsCsv(
  snapshot: DatabaseSnapshot
): Promise<{ fileName: string; shared: boolean }> {
  const csv = serializeTransactionsToCsv(
    snapshot.transactions,
    snapshot.accounts,
    snapshot.categories,
    snapshot.household_members
  );
  const fileName = `khazanix-transactions-${fileDateStamp()}.csv`;
  return writeAndShareTextFile(fileName, csv, 'text/csv', 'Export Khazanix Transactions (CSV)');
}

export async function pickAndParseJsonBackup(): Promise<BackupPayload | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (result.canceled || !result.assets?.[0]) {
    return null;
  }

  const asset = result.assets[0];
  let rawText: string;

  if (Platform.OS === 'web') {
    const webFile = asset.file;
    if (webFile) {
      rawText = await webFile.text();
    } else {
      const response = await fetch(asset.uri);
      rawText = await response.text();
    }
  } else {
    const file = new File(asset.uri);
    rawText = await file.text();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  return validateBackupPayload(parsed);
}

/** Pick a CSV file (bank statement / Money Manager / Ivy) and return its text. */
export async function pickCsvText(): Promise<{ fileName: string; text: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['text/csv', 'text/comma-separated-values', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || !result.assets?.[0]) return null;
  const asset = result.assets[0];
  let text: string;
  if (Platform.OS === 'web') {
    if (asset.file) {
      text = await asset.file.text();
    } else {
      const response = await fetch(asset.uri);
      text = await response.text();
    }
  } else {
    text = await new File(asset.uri).text();
  }
  return { fileName: asset.name ?? 'import.csv', text };
}

/** Password-encrypted backup archive (#21); password is never stored. */
export async function exportEncryptedBackup(
  snapshot: DatabaseSnapshot,
  password: string,
  appVersion = '0.2.0',
  scope: 'all' | 'workspace' = 'all',
  workspaceId?: string
): Promise<{ fileName: string; shared: boolean }> {
  const payload = buildBackupPayload(snapshot, appVersion, workspaceId, scope);
  const envelope = await encryptBackupPayload(payload, password, (count) =>
    Crypto.getRandomBytesAsync(count)
  );
  const fileName = `khazanix-backup-${fileDateStamp()}.encrypted.json`;
  return writeAndShareTextFile(
    fileName,
    JSON.stringify(envelope, null, 2),
    'application/json',
    'Export Encrypted Khazanix Backup'
  );
}

export type PickedBackup =
  | { kind: 'encrypted'; envelope: EncryptedBackupEnvelope }
  | { kind: 'plain'; payload: BackupPayload };

/** Pick a backup file and classify it without importing anything yet. */
export async function pickBackupFile(): Promise<PickedBackup | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || !result.assets?.[0]) return null;
  const asset = result.assets[0];
  let rawText: string;
  if (Platform.OS === 'web') {
    rawText = asset.file ? await asset.file.text() : await (await fetch(asset.uri)).text();
  } else {
    rawText = await new File(asset.uri).text();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Selected file is not valid JSON. Nothing was imported.');
  }
  if (isEncryptedBackup(parsed)) {
    return { kind: 'encrypted', envelope: parsed };
  }
  return { kind: 'plain', payload: validateBackupPayload(parsed) };
}

export async function decryptPickedBackup(
  envelope: EncryptedBackupEnvelope,
  password: string
): Promise<BackupPayload> {
  return decryptBackupEnvelope(envelope, password);
}
