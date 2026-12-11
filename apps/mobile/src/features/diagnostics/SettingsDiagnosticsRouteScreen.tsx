import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import * as Application from "expo-application";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { T, useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { crashReportsEnabledPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { solus } from "../../runtime";
import { crashReportingAvailable, setCrashReportsEnabled } from "../observability/observe";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import {
  formatStartupCrashReport,
  parseStartupCrashRecords,
  type StartupCrashRecord,
} from "./crash-log-model";

const LOG_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type CrashLogState =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "ready"; readonly records: ReadonlyArray<StartupCrashRecord> };

function useCrashLogState(): CrashLogState {
  const [state, setState] = useState<CrashLogState>(
    Updates.isEnabled ? { status: "loading" } : { status: "unavailable" },
  );
  useEffect(() => {
    if (!Updates.isEnabled) return;
    let current = true;
    Updates.readLogEntriesAsync(LOG_WINDOW_MS).then(
      (entries) => {
        if (current) setState({ status: "ready", records: parseStartupCrashRecords(entries) });
      },
      (error: unknown) => {
        console.warn("[diagnostics] could not read the expo-updates log", error);
        if (current) setState({ status: "unavailable" });
      },
    );
    return () => {
      current = false;
    };
  }, []);
  return state;
}

function appIdentity() {
  return {
    version: Constants.expoConfig?.version ?? "0.0.0",
    build: Application.nativeBuildVersion ?? "dev",
  };
}

export function SettingsDiagnosticsRouteScreen() {
  const insets = useSafeAreaInsets();
  const state = useCrashLogState();
  const gt = useGT();
  const [copied, setCopied] = useState(false);

  const records = state.status === "ready" ? state.records : [];
  const copyReport = async () => {
    const ok = await tryCopyTextWithHaptic(formatStartupCrashReport(records, appIdentity()), {
      target: "crash report",
    });
    if (ok) setCopied(true);
  };

  return (
    <SettingsScreen title={gt("Diagnostics")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {crashReportingAvailable ? <CrashReportsSetting /> : null}

        <SettingsSection title={gt("Startup crashes")}>
          {state.status === "loading" ? (
            <View className="items-center gap-3 px-6 py-8">
              <AppActivityIndicator />
              <Text className="text-center text-sm text-foreground-muted">
                <T>Reading crash log…</T>
              </Text>
            </View>
          ) : state.status === "unavailable" ? (
            <EmptyState
              icon="exclamationmark.triangle"
              title={gt("Crash log unavailable")}
              detail={gt("Startup crash records are only kept in store and TestFlight builds.")}
            />
          ) : records.length === 0 ? (
            <EmptyState
              icon="checkmark.circle"
              title={gt("No startup crashes")}
              detail={gt("Nothing has taken the app down during launch in the last 7 days.")}
            />
          ) : (
            records.map((record, index) => (
              <CrashRow key={record.timestamp} record={record} first={index === 0} />
            ))
          )}
        </SettingsSection>

        <View className="gap-3">
          <SettingsSection title={gt("Actions")}>
            <SettingsActionRow
              icon={copied ? "checkmark" : "doc.on.doc"}
              label={copied ? gt("Copied") : gt("Copy crash report")}
              disabled={state.status !== "ready"}
              onPress={() => void copyReport()}
            />
          </SettingsSection>
          <Text className="px-2 text-sm leading-normal text-foreground-muted">
            <T>
              Paste the report into a GitHub issue. It contains the app version, the JavaScript
              error message, and the component stack. Error messages can quote values from the app,
              so read it over before sharing.
            </T>
          </Text>
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

function CrashReportsSetting() {
  const enabled =
    useDevicePreference(solus.devicePreferences, crashReportsEnabledPreference) !== false;
  const gt = useGT();

  const change = (value: boolean) => {
    solus.devicePreferences.set(crashReportsEnabledPreference, value);
    setCrashReportsEnabled(value).catch((error: unknown) => {
      console.warn("[diagnostics] could not apply the crash report setting", error);
    });
  };

  return (
    <View className="gap-3">
      <SettingsSection title={gt("Crash reports")}>
        <SettingsSwitchRow
          icon="tray.and.arrow.up"
          label={gt("Send crash reports")}
          value={enabled}
          onValueChange={change}
        />
      </SettingsSection>
      <Text className="px-2 text-sm leading-normal text-foreground-muted">
        <T>
          When the app crashes or hits an error, it sends the error message, the stack trace, the
          app version, and the device model and OS version to the Solus team. Each launch also
          sends startup timings. Reports carry a random ID for this install.
        </T>
      </Text>
    </View>
  );
}

function EmptyState(props: {
  readonly icon: "exclamationmark.triangle" | "checkmark.circle";
  readonly title: string;
  readonly detail: string;
}) {
  return (
    <View className="items-center gap-2 px-6 py-8">
      <SymbolView
        name={props.icon}
        size={28}
        tintColorClassName="accent-icon"
        type="monochrome"
        weight="regular"
      />
      <Text className="text-center text-base text-foreground">{props.title}</Text>
      <Text className="text-center text-sm text-foreground-muted">{props.detail}</Text>
    </View>
  );
}

function CrashRow(props: { readonly record: StartupCrashRecord; readonly first: boolean }) {
  const { record } = props;
  return (
    <View className={props.first ? "gap-1.5 p-4" : "gap-1.5 border-t border-border-subtle p-4"}>
      <Text className="text-xs text-foreground-muted">
        {new Date(record.timestamp).toLocaleString()}
      </Text>
      <Text selectable className="text-base leading-snug text-danger-foreground">
        {record.description}
      </Text>
      {record.frames.length > 0 ? (
        <Text selectable className="font-mono text-xs leading-snug text-foreground-muted">
          {record.frames.slice(0, 4).join("\n")}
        </Text>
      ) : null}
    </View>
  );
}
