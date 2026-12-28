import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

export interface PickedLocalAsset {
  fileName: string;
  mimeType: string;
  localUri: string;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'attachment';
}

async function copyIntoVaultDirectory(sourceUri: string, fileName: string): Promise<string> {
  if (Platform.OS === 'web') {
    return sourceUri;
  }

  const vaultDir = new Directory(Paths.document, 'vault');
  if (!vaultDir.exists) {
    vaultDir.create({ idempotent: true, intermediates: true });
  }
  const destName = `${Date.now()}-${sanitizeFileName(fileName)}`;
  const destination = new File(vaultDir, destName);
  const source = new File(sourceUri);
  await source.copy(destination, { overwrite: true });
  return destination.uri;
}

export async function pickReceiptPhoto(): Promise<PickedLocalAsset | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Photo library permission is required to attach receipt images.');
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.85,
  });

  if (result.canceled || !result.assets?.[0]) {
    return null;
  }

  const asset = result.assets[0];
  const fileName = asset.fileName ?? `receipt-${Date.now()}.jpg`;
  const localUri = await copyIntoVaultDirectory(asset.uri, fileName);

  return {
    fileName,
    mimeType: asset.mimeType ?? 'image/jpeg',
    localUri,
  };
}

export async function pickPolicyDocument(): Promise<PickedLocalAsset | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/pdf', 'image/*', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (result.canceled || !result.assets?.[0]) {
    return null;
  }

  const asset = result.assets[0];
  const fileName = asset.name ?? `document-${Date.now()}`;
  const localUri = await copyIntoVaultDirectory(asset.uri, fileName);

  return {
    fileName,
    mimeType: asset.mimeType ?? 'application/octet-stream',
    localUri,
  };
}

export async function shareLocalAttachment(uri: string, mimeType?: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    throw new Error('Opening local native files is supported on iOS and Android.');
  }
  const file = new File(uri);
  if (!file.exists) {
    throw new Error('Local file could not be found on this device.');
  }
  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new Error('Sharing is not available on this device.');
  }
  await Sharing.shareAsync(uri, {
    mimeType: mimeType ?? undefined,
    dialogTitle: 'Open or Share Vault File',
  });
}
