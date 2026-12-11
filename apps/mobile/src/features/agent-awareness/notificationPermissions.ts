import { Listeners } from "@solus-mobile/lib/listeners";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { subscribeAppActive } from "../../lib/appState";

export type NotificationPermissionResult =
  | { readonly type: "unsupported" }
  | { readonly type: "granted" }
  | { readonly type: "denied"; readonly canAskAgain: boolean };

export type NotificationPermissionStatus = "checking" | "enabled" | "disabled";

export const notificationPermissionChanges = new Listeners();

let permissionStatus: NotificationPermissionStatus = "checking";
let latestPermissionRead = 0;

function setNotificationPermissionStatus(status: NotificationPermissionStatus): void {
  if (status === permissionStatus) return;
  permissionStatus = status;
  notificationPermissionChanges.notify();
}

export function notificationPermissionStatus(): NotificationPermissionStatus {
  return permissionStatus;
}

function refreshNotificationPermission(): void {
  const read = ++latestPermissionRead;
  void Notifications.getPermissionsAsync().then(
    ({ granted }) => {
      if (read === latestPermissionRead)
        setNotificationPermissionStatus(granted ? "enabled" : "disabled");
    },
    () => {
      if (read === latestPermissionRead) setNotificationPermissionStatus("disabled");
    },
  );
}

export function watchNotificationPermission(): () => void {
  refreshNotificationPermission();
  return subscribeAppActive(refreshNotificationPermission);
}

export async function requestAgentNotifications(): Promise<NotificationPermissionResult> {
  const result = await askForAgentNotifications();
  latestPermissionRead++;
  setNotificationPermissionStatus(result.type === "granted" ? "enabled" : "disabled");
  return result;
}

async function askForAgentNotifications(): Promise<NotificationPermissionResult> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return { type: "unsupported" };
  }

  await setupAgentAlertChannels();

  const existing = await Notifications.getPermissionsAsync();
  if (existing.granted) {
    return { type: "granted" };
  }

  if (!existing.canAskAgain) {
    return { type: "denied", canAskAgain: false };
  }

  const requested = await Notifications.requestPermissionsAsync({
    ios: {
      allowAlert: true,
      allowBadge: true,
      allowSound: true,
    },
  });
  return requested.granted
    ? { type: "granted" }
    : { type: "denied", canAskAgain: requested.canAskAgain };
}

export async function setupAgentAlertChannels(): Promise<void> {
  if (Platform.OS !== "android") return;
  const name = m(msg("Agent alerts"));
  await Promise.all([
    Notifications.setNotificationChannelAsync("agent-alerts", {
      name,
      importance: Notifications.AndroidImportance.HIGH,
    }),
    Notifications.setNotificationChannelAsync("agent-alerts-silent", {
      name: `${name} (silent)`,
      importance: Notifications.AndroidImportance.HIGH,
      sound: null,
      enableVibrate: false,
    }),
  ]);
}
