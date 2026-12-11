import { msg, T, useGT, useMessages } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import {
  DEFAULT_COMPOSER_ENTER_BEHAVIOR,
  type ComposerEnterBehavior,
} from "../../lib/composerEnterBehavior";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { composerEnterBehaviorPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { solus } from "../../runtime";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const SEND_MODIFIER = Platform.OS === "android" ? "Ctrl" : "Command";

const ENTER_BEHAVIOR_OPTIONS: ReadonlyArray<{
  readonly behavior: ComposerEnterBehavior;
  readonly label: string;
  readonly description: string;
}> = [
  {
    behavior: "send",
    label: msg("Send message"),
    description: msg("{returnKey} sends the message. {shiftReturn} inserts a new line.", {
      returnKey: "Return",
      shiftReturn: "Shift-Return",
    }),
  },
  {
    behavior: "newline",
    label: msg("Insert new line"),
    description: msg("{returnKey} inserts a new line. {sendKeys} sends the message.", {
      returnKey: "Return",
      sendKeys: `${SEND_MODIFIER}-Return`,
    }),
  },
];

export function SettingsKeyboardRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const selectedBehavior =
    useDevicePreference(solus.devicePreferences, composerEnterBehaviorPreference) ??
    DEFAULT_COMPOSER_ENTER_BEHAVIOR;

  return (
    <SettingsScreen title={gt("Keyboard")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection title={gt("Return key")}>
          {ENTER_BEHAVIOR_OPTIONS.map((option, index) => (
            <SettingsChoiceRow
              key={option.behavior}
              label={m(option.label)}
              description={m(option.description)}
              selected={selectedBehavior === option.behavior}
              separated={index > 0}
              onPress={() => {
                solus.devicePreferences.set(composerEnterBehaviorPreference, option.behavior);
              }}
            />
          ))}
        </SettingsSection>
        <Text className="px-2 text-sm text-foreground-muted">
          <T>Applies to the composer when a hardware keyboard is connected.</T>
        </Text>
      </ScrollView>
    </SettingsScreen>
  );
}
