import { ScreenScrollView as ScrollView } from "../components/ui/ScreenScrollView";
import {
  NOTIFICATION_ALERT_COPY,
  NOTIFICATION_GROUP_COPY,
} from "@solus/client-core/notifications/presentation";
import {
  NOTIFICATION_ALERTS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_GROUPS,
  type NotificationChannel,
  type NotificationGroup,
} from "@solus/contracts/notifications";
import { useAtom } from "@effect/atom-react";
import * as Notifications from "expo-notifications";
import * as Effect from "effect/Effect";
import { Linking, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useListened } from "@solus-mobile/app/app-context";
import { solus as app } from "./runtime";

import * as Dialog from "../components/ui/Dialog";
import {
  openAndroidLiveUpdateSettings,
  supportsAndroidLiveUpdateSettings,
  supportsLocalAndroidActivity,
} from "../features/agent-awareness/androidNotifications";
import { requestAgentNotificationPermission } from "../features/agent-awareness/notificationPermissions";
import { makePermissionStatusAtom } from "../lib/permissionStatusAtom";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { AppText as Text } from "../components/ui/AppText";
import { SettingsScreen } from "../features/settings/components/SettingsScreen";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../features/settings/components/SettingsSwitchRow";
import { Menu } from "../components/ui/Menu";
import { NOTIFICATION_CHANNEL_LABELS } from "./settings-labels";

type PermissionStatus = "checking" | "enabled" | "disabled";

const notificationStatus = makePermissionStatusAtom<PermissionStatus>({
  label: "solus:notification-permission",
  initial: "checking",
  read: () => Notifications.getPermissionsAsync().then(
    ({ granted }) => granted ? "enabled" : "disabled",
    () => "disabled",
  ),
});

export function NotificationSettingsScreen() {
  const insets = useSafeAreaInsets();
  const [permission, setPermission] = useAtom(notificationStatus);
  const ios = Platform.OS === "ios";
  const supportsActivity = ios || supportsLocalAndroidActivity();
  const liveActivities = useListened(app.liveActivity.changes, app.liveActivity.enabled);

  const allowNotifications = async () => {
    try {
      const result = await Effect.runPromise(requestAgentNotificationPermission);
      setPermission(result.type === "granted" ? "enabled" : "disabled");
      if (result.type === "granted" && !ios && app.liveActivity.enabled()) app.liveActivity.set(true);
      if (result.type === "denied" && !result.canAskAgain) await Linking.openSettings();
    } catch {
      Dialog.alert("Notifications unavailable", "Could not request notification access.");
    }
  };

  return (
    <SettingsScreen title="Notifications">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <View className="gap-3">
          <SettingsSection title="Device notifications">
            {permission === "disabled" ? (
              <SettingsRow icon="bell.badge" label="Allow notifications" onPress={() => void allowNotifications()} />
            ) : null}
            <SettingsRow
              icon="gearshape"
              label="Open system settings"
              onPress={() => void Linking.openSettings()}
            />
          </SettingsSection>
        </View>

        {supportsActivity ? (
          <View className="gap-3">
            <SettingsSection title="Agent activity">
              <SettingsSwitchRow
                icon="bolt.circle"
                label={ios ? "Live Activity Updates" : "Ongoing Activity Updates"}
                subtitle={ios
                  ? "Show agent work on the Lock Screen and in the Dynamic Island."
                  : "Show agent work in an ongoing notification."}
                value={liveActivities}
                onValueChange={(on) => {
                  app.liveActivity.set(on);
                  if (on && !ios && permission === "disabled") void allowNotifications();
                }}
              />
              {supportsAndroidLiveUpdateSettings() ? (
                <SettingsRow
                  icon="gearshape"
                  label="Open Live Update settings"
                  onPress={() => void openAndroidLiveUpdateSettings()}
                />
              ) : null}
            </SettingsSection>
            <Text className="px-2 text-sm text-foreground-muted">
              {ios
                ? "Linked hosts can update an existing Live Activity while Solus is closed."
                : "Activity updates while this device can reach its connected hosts."}
            </Text>
          </View>
        ) : null}

        <View className="gap-3">
          <SettingsSection title="Delivery">
            {NOTIFICATION_CHANNELS.map((channel) => (
              <NotificationChannelRow key={channel} channel={channel} />
            ))}
          </SettingsSection>
          <Text className="px-2 text-sm text-foreground-muted">How your clients alert you.</Text>
        </View>

        <View className="gap-3">
          <SettingsSection title="Alerts">
            {NOTIFICATION_GROUPS.map((group) => (
              <NotificationLevelRow key={group} group={group} />
            ))}
          </SettingsSection>
          <Text className="px-2 text-sm text-foreground-muted">
            Loud uses all channels. Quiet uses only an in-app banner. This device alerts you about
            questions and runs. Desktop and web use all groups.
          </Text>
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

function useNotificationSettings() {
  return useListened(app.personal.changes, () => app.personal.current().notifications);
}

function NotificationChannelRow({ channel }: { readonly channel: NotificationChannel }) {
  const notifications = useNotificationSettings();
  return (
    <SettingsSwitchRow
      label={NOTIFICATION_CHANNEL_LABELS[channel]}
      value={notifications.channels[channel]}
      onValueChange={(on) =>
        app.personal.set({
          notifications: {
            ...notifications,
            channels: { ...notifications.channels, [channel]: on },
          },
        })
      }
    />
  );
}

function NotificationLevelRow({ group }: { readonly group: NotificationGroup }) {
  const notifications = useNotificationSettings();
  const level = notifications.levels[group];
  return (
    <Menu
      actions={NOTIFICATION_ALERTS.map((alert) => ({
        id: alert,
        title: NOTIFICATION_ALERT_COPY[alert].label,
        state: alert === level ? "on" : "off",
      }))}
      onPressAction={({ nativeEvent: { event } }) => {
        const next = NOTIFICATION_ALERTS.find((alert) => alert === event);
        if (!next) return;
        app.personal.set({
          notifications: { ...notifications, levels: { ...notifications.levels, [group]: next } },
        });
      }}
    >
      <SettingsRow
        icon={undefined}
        label={NOTIFICATION_GROUP_COPY[group].label}
        value={NOTIFICATION_ALERT_COPY[level].label}
      />
    </Menu>
  );
}
