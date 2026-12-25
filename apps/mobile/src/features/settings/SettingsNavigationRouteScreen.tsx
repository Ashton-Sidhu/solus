import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  resolveHiddenNavigationTabs,
  SHARED_SLOT_TABS,
  toggleNavigationTabVisibility,
} from "../layout/workspace/navigation-tab-order";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { hiddenNavigationTabsPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { solus } from "../../runtime";
import { NAVIGATION_TAB_ICONS, WORKSPACE_TAB_LABELS } from "../layout/workspace/navigation-tabs";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

export function SettingsNavigationRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const hidden = resolveHiddenNavigationTabs(
    useDevicePreference(solus.devicePreferences, hiddenNavigationTabsPreference),
  );
  return (
    <SettingsScreen title={gt("Navigation tabs")}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <Text className="px-2 text-sm text-foreground-muted">
          {gt(
            "Choose which lists appear in navigation on this device. Settings is always available.",
          )}
        </Text>
        <SettingsSection title={gt("Navigation entries")}>
          {SHARED_SLOT_TABS.map((tab) => (
            <View key={tab} className="flex-row items-center gap-3 px-4 py-3">
              <SymbolView
                name={NAVIGATION_TAB_ICONS[tab]}
                size={22}
                tintColorClassName="accent-icon"
              />
              <View className="flex-1">
                <Text>{m(WORKSPACE_TAB_LABELS[tab])}</Text>
                <Text className="text-xs text-foreground-muted">
                  {hidden.includes(tab)
                    ? gt("Hidden", { $context: "navigation tab visibility status" })
                    : gt("Enabled")}
                </Text>
              </View>
              <IconButton
                icon={hidden.includes(tab) ? "eye.slash" : "eye"}
                accessibilityLabel={
                  hidden.includes(tab)
                    ? gt("Show {tab}", { tab: m(WORKSPACE_TAB_LABELS[tab]) })
                    : gt("Hide {tab}", { tab: m(WORKSPACE_TAB_LABELS[tab]) })
                }
                onPress={() => {
                  solus.devicePreferences.set(
                    hiddenNavigationTabsPreference,
                    toggleNavigationTabVisibility(
                      solus.devicePreferences.get(hiddenNavigationTabsPreference),
                      tab,
                    ),
                  );
                }}
              />
            </View>
          ))}
        </SettingsSection>
        <Button
          label={gt("Reset visibility")}
          tone="text"
          disabled={hidden.length === 0}
          onPress={() => solus.devicePreferences.set(hiddenNavigationTabsPreference, [])}
        />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
