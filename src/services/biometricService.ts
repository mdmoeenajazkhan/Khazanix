import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';

export interface BiometricStatus {
  available: boolean;
  enrolled: boolean;
  label: string;
}

export async function getBiometricStatus(): Promise<BiometricStatus> {
  if (Platform.OS === 'web') {
    return {
      available: false,
      enrolled: false,
      label: 'Not available on Web',
    };
  }

  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const isEnrolled = hasHardware ? await LocalAuthentication.isEnrolledAsync() : false;
    const types = hasHardware
      ? await LocalAuthentication.supportedAuthenticationTypesAsync()
      : [];

    let label = 'Device Biometrics';
    if (Platform.OS === 'ios') {
      if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
        label = 'Face ID';
      } else if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
        label = 'Touch ID';
      }
    } else {
      if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
        label = 'Fingerprint';
      } else if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
        label = 'Face Unlock';
      }
    }

    return {
      available: hasHardware,
      enrolled: isEnrolled,
      label,
    };
  } catch {
    return {
      available: false,
      enrolled: false,
      label: 'Unavailable',
    };
  }
}

export async function promptBiometricAuth(promptMessage = 'Unlock Khazanix'): Promise<{
  success: boolean;
  error?: string;
}> {
  if (Platform.OS === 'web') {
    return { success: false, error: 'Biometric authentication requires Android or iOS.' };
  }

  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      fallbackLabel: 'Use Passcode',
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    return {
      success: result.success,
      error: result.success ? undefined : result.error,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Biometric authentication failed.',
    };
  }
}
