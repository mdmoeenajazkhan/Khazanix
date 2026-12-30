import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import type { RecurringRenewal } from '../types/domain';
import { planRenewalReminders } from '../utils/reminders';

/**
 * Local renewal reminders (#19). Scheduled on-device with
 * expo-notifications — no push server, no token, nothing leaves the
 * phone. Local notifications work in Expo Go; remote push does not
 * (and is not used). Web has no local scheduling: in-app due lists only.
 */

export type ReminderPermission = 'granted' | 'denied' | 'undetermined' | 'unsupported';

const CHANNEL_ID = 'renewal-reminders';
let handlerSet = false;

function ensureHandler(): void {
  if (handlerSet || Platform.OS === 'web') return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Renewal reminders',
    importance: 5, // AndroidImportance.DEFAULT
  });
}

export async function getReminderPermission(): Promise<ReminderPermission> {
  if (Platform.OS === 'web') return 'unsupported';
  try {
    const status = await Notifications.getPermissionsAsync();
    if (status.granted) return 'granted';
    return status.canAskAgain ? 'undetermined' : 'denied';
  } catch {
    return 'unsupported';
  }
}

/** Asks the OS for notification permission (call only on user action). */
export async function requestReminderPermission(): Promise<ReminderPermission> {
  if (Platform.OS === 'web') return 'unsupported';
  try {
    ensureHandler();
    await ensureChannel();
    const status = await Notifications.requestPermissionsAsync();
    if (status.granted) return 'granted';
    return status.canAskAgain ? 'undetermined' : 'denied';
  } catch {
    return 'unsupported';
  }
}

/**
 * Replaces all Khazanix-scheduled reminders with the current plan.
 * Called whenever renewals/preferences change (add/edit/paid/delete
 * all flow through the snapshot), so schedules never go stale.
 * Returns how many reminders are scheduled; 0 when off/denied/web.
 */
export async function syncRenewalReminders(
  renewals: RecurringRenewal[],
  enabled: boolean,
  currencySymbol = '₹',
  currencyCode = 'INR'
): Promise<number> {
  if (Platform.OS === 'web') return 0;
  try {
    ensureHandler();
    const existing = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      existing
        .filter((n) => n.identifier.startsWith('khazanix-renewal-'))
        .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier))
    );
    if (!enabled) return 0;
    if ((await getReminderPermission()) !== 'granted') return 0;
    await ensureChannel();
    const plan = planRenewalReminders(renewals, new Date(), currencySymbol, currencyCode);
    for (const reminder of plan) {
      await Notifications.scheduleNotificationAsync({
        identifier: reminder.identifier,
        content: { title: reminder.title, body: reminder.body },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: reminder.fireAt,
          channelId: CHANNEL_ID,
        },
      });
    }
    return plan.length;
  } catch {
    return 0;
  }
}
