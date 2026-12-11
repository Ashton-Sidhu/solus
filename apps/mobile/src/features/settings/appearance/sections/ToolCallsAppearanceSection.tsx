import { msg, T, useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { ListChoiceRow } from "../../../../components/ui/ListChoiceRow";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import {
  toolCallVisibilityPreference,
  type ToolCallVisibility,
} from "@solus-mobile/features/preferences/device-preference-fields";
import { solus } from "../../../../runtime";
import { SettingsSection } from "../../components/SettingsSection";

const TOOL_CALL_VISIBILITY_OPTIONS: ReadonlyArray<{
  readonly value: ToolCallVisibility;
  readonly label: string;
}> = [
  { value: "showAll", label: msg("Show all") },
  { value: "hideSuccessful", label: msg("Hide successful") },
  { value: "hideAll", label: msg("Hide all") },
];

export function ToolCallsAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const selected =
    useDevicePreference(solus.devicePreferences, toolCallVisibilityPreference) ?? "showAll";

  return (
    <View className="gap-3">
      <SettingsSection title={gt("Tool calls in chat")}>
        {TOOL_CALL_VISIBILITY_OPTIONS.map((option, index) => (
          <ListChoiceRow
            key={option.value}
            label={m(option.label)}
            selected={selected === option.value}
            separated={index > 0}
            onPress={() => {
              solus.devicePreferences.set(toolCallVisibilityPreference, option.value);
            }}
          />
        ))}
      </SettingsSection>
      <Text className="px-2 text-sm text-foreground-muted">
        <T>
          Hide the commands, edits, and searches agents run. Hide successful keeps failures.
          Approvals, questions, and errors always show.
        </T>
      </Text>
    </View>
  );
}
