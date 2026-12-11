import { T, useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import {
  useLastProjectForNewSessionsPreference,
  workingShelfEnabledPreference,
} from "@solus-mobile/features/preferences/device-preference-fields";
import { solus } from "../../runtime";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function WorkingSectionSettings() {
  const gt = useGT();
  const workingShelfEnabled =
    useDevicePreference(solus.devicePreferences, workingShelfEnabledPreference) !== false;

  return (
    <View className="gap-3">
      <SettingsSection title={gt("Sidebar")}>
        <SettingsSwitchRow
          icon="bolt.circle"
          label={gt("Working section")}
          value={workingShelfEnabled}
          onValueChange={(value) => {
            solus.devicePreferences.set(workingShelfEnabledPreference, value);
          }}
        />
      </SettingsSection>
      <Text className="px-2 text-sm text-foreground-muted">
        <T>
          Fold working and monitoring threads into a Working section. They return to the top of the
          list when they need you. While this is on, active threads are ordered by time and cannot
          be moved.
        </T>
      </Text>
    </View>
  );
}

export function NewThreadSettingsSection() {
  const gt = useGT();
  const useLastProject =
    useDevicePreference(solus.devicePreferences, useLastProjectForNewSessionsPreference) !== false;

  return (
    <SettingsSection title={gt("New threads")}>
      <SettingsSwitchRow
        icon="square.and.pencil"
        label={gt("Use last project")}
        subtitle={gt("Start new threads in the last project you used on this device.")}
        value={useLastProject}
        onValueChange={(value) => {
          solus.devicePreferences.set(useLastProjectForNewSessionsPreference, value);
        }}
      />
    </SettingsSection>
  );
}
