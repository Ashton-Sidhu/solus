import { useEffect } from "react";
import { Alert, View } from "react-native";
import {
  hostChangeQuestion,
  hostsToChange,
  unchangeableHosts,
  valuesByHost,
  type HostAccessEntry,
  type HostAccessValues,
} from "@solus/client-core/host-access-changes";
import type { HostAvailability } from "@solus/client-core/host-availability";
import { useListened } from "@solus-mobile/app/app-context";
import type {
  AvailabilityHost,
  SharedHostSetting,
  SharedSettingView,
} from "@solus-mobile/features/hosts/host-availability-changes";
import { AppText } from "../../../components/ui/AppText";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { solus } from "../../../runtime";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { useSolusSettingsFilter } from "../settings-environment-filter";
import { Note } from "../SettingsFeedback";

const AVAILABILITY_LABELS = {
  "local-only": "Local only",
  reachable: "Reachable from my devices",
  connected: "Connected to my account",
} satisfies Record<HostAvailability, string>;

function sharedValue<Value>(entries: readonly HostAccessEntry<Value>[]): Value | null {
  const values = new Set(entries.flatMap((entry) => (entry.state === "open" ? [entry.value] : [])));
  return values.size === 1 ? [...values][0]! : null;
}

function change<Setting extends SharedHostSetting>(
  hosts: readonly AvailabilityHost[],
  view: SharedSettingView<Setting>,
  setting: Setting,
  next: HostAccessValues[Setting],
) {
  const changedIds = new Set(hostsToChange(view.entries, next).map((entry) => entry.hostId));
  const question = hostChangeQuestion(
    setting,
    next,
    view.readings.filter((reading) => changedIds.has(reading.hostId)),
  );
  const apply = () => void solus.hostAvailability.changeAll(hosts, setting, next);
  if (!question) return apply();
  Alert.alert(question.title, question.description, [
    { text: "Cancel", style: "cancel" },
    { text: question.confirmLabel, onPress: apply },
  ]);
}

function Outcome<Setting extends SharedHostSetting>(props: {
  hosts: readonly AvailabilityHost[];
  view: SharedSettingView<Setting>;
  setting: Setting;
  mixed: string | null;
  isChanging: boolean;
}) {
  const { entries, failures } = props.view;
  const notes = [
    ...(entries.some((entry) => entry.state === "reading") ? ["Reading hosts…"] : []),
    ...(props.mixed ? [`Mixed: ${props.mixed}`] : []),
    ...unchangeableHosts(entries),
  ];
  return (
    <>
      {notes.length > 0 ? (
        <View className="border-t border-border-subtle">
          {notes.map((note) => (
            <Note key={note}>{note}</Note>
          ))}
        </View>
      ) : null}
      {failures.length > 0 ? (
        <View className="border-t border-border-subtle">
          {failures.map((failure) => (
            <AppText
              key={failure.hostId}
              accessibilityRole="alert"
              className="px-4 pt-3 text-sm text-danger-foreground"
            >
              Could not change {failure.label}: {failure.message}
            </AppText>
          ))}
          <SettingsRow
            icon="arrow.clockwise"
            label="Try again"
            disabled={props.isChanging}
            onPress={() => void solus.hostAvailability.retry(props.hosts, props.setting)}
          />
        </View>
      ) : null}
    </>
  );
}

export function AllHostsAvailability({ hosts }: { hosts: readonly AvailabilityHost[] }) {
  const { selectedIds, toggleHost } = useSolusSettingsFilter();
  const store = solus.hostAvailability;
  const checked = hosts.filter((host) => !selectedIds || selectedIds.has(host.id));
  const availability = useListened(store.changes, () => store.view(checked, "availability"));
  const sharing = useListened(store.changes, () => store.view(checked, "addressSharing"));
  const pending = useListened(store.changes, store.pending);
  const isSignedIn = useListened(solus.account.changes, () => solus.account.isSignedIn);
  const watchedIds = hosts.map((host) => host.id).join("\n");
  useEffect(
    () => solus.hostAvailability.watch(watchedIds.split("\n").filter(Boolean)),
    [watchedIds],
  );

  const isChanging = pending !== null;
  const current = pending?.availability ?? sharedValue(availability.entries);
  const hasAvailability = availability.entries.some((entry) => entry.state === "open");
  const canShare = sharing.entries.some((entry) => entry.state === "open");
  return (
    <>
      <SettingsSection title="Hosts to change" footer="Pick one host above for its apps and devices.">
        {hosts.map((host, index) => (
          <View key={host.id} className={index > 0 ? "border-t border-border-subtle" : undefined}>
            <ListToggleRow
              label={host.label}
              value={!selectedIds || selectedIds.has(host.id)}
              disabled={isChanging}
              onValueChange={() => toggleHost(host.id)}
            />
          </View>
        ))}
      </SettingsSection>
      {checked.length === 0 ? (
        <Note>Turn on at least one host to change it.</Note>
      ) : (
        <>
          <SettingsSection title="Availability" footer="To set Local only, use the desktop on that host.">
            <ListChoiceRow
              label={AVAILABILITY_LABELS.reachable}
              description="Your paired devices use them. No session data goes to Solus Cloud."
              selected={current === "reachable"}
              disabled={isChanging || !hasAvailability}
              onPress={() => change(checked, availability, "availability", "reachable")}
            />
            <ListChoiceRow
              label={AVAILABILITY_LABELS.connected}
              description={isSignedIn ? "Sessions sync to Solus Cloud." : "Sign in to connect"}
              separated
              selected={current === "connected"}
              disabled={isChanging || !hasAvailability || !isSignedIn}
              onPress={() => change(checked, availability, "availability", "connected")}
            />
            <Outcome
              hosts={checked}
              view={availability}
              setting="availability"
              isChanging={isChanging}
              mixed={valuesByHost(availability.entries, (value) => AVAILABILITY_LABELS[value])}
            />
          </SettingsSection>
          <SettingsSection title="Addresses">
            <ListToggleRow
              label="Share their addresses"
              description="Your signed-in devices find these hosts at their own secure addresses."
              value={canShare ? (pending?.addressSharing ?? sharedValue(sharing.entries)) : false}
              disabled={isChanging || !canShare}
              onValueChange={(shared) => change(checked, sharing, "addressSharing", shared)}
            />
            <Outcome
              hosts={checked}
              view={sharing}
              setting="addressSharing"
              isChanging={isChanging}
              mixed={valuesByHost(sharing.entries, (isShared) => (isShared ? "Shared" : "Not shared"))}
            />
          </SettingsSection>
        </>
      )}
    </>
  );
}
