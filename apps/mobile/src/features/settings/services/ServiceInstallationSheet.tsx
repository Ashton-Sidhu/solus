import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  serviceInstallUrl,
  serviceLimitsChange,
  serviceLimitsDraft,
  SERVICE_LIMITS_RULE,
} from "@solus/client-core/service-installations";
import {
  CALLBACK_FAILS_TEXT,
  serviceLimitsText,
  serviceNamesText,
  type ServiceInstallation,
} from "@solus/contracts/services";
import { RUN_STATUS_LABELS } from "@solus/contracts/service-runs";
import { useListened } from "@solus-mobile/app/app-context";
import {
  PERMISSION_MODE_TEXT,
  PERMISSION_MODES,
} from "@solus-mobile/features/conversation/lib/run-settings";
import { RelativeTime } from "../../../components/RelativeTime";
import { AppText, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { Sheet } from "../../../components/ui/Sheet";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { solus } from "../../../runtime";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { SettingsSwitchRow } from "../components/SettingsSwitchRow";
import { Note } from "../SettingsFeedback";

export async function openOnSolusCloud(url: string) {
  if (!(await tryOpenExternalUrl(url))) Dialog.alert("Could not open Solus Cloud in your browser");
}

const NUMBERS = [
  { key: "maxOpenRuns", label: "Runs at one time" },
  { key: "maxRunsPerDay", label: "Runs for each day" },
  { key: "maxMinutes", label: "Minutes for each run" },
] as const;

export function ServiceInstallationSheet({
  installation,
  consoleUrl,
  onClose,
}: {
  installation: ServiceInstallation;
  consoleUrl: string;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const isBusy = useListened(
    solus.services.changes,
    () => solus.services.busyInstallationId !== null,
  );
  const [error, setError] = useState<string | null>(null);
  const { service, sponsor, isSponsor } = installation;

  const revoke = () =>
    Dialog.confirm({
      title: `Revoke ${service.name}?`,
      message: `The service cannot start or read work for ${isSponsor ? "you" : sponsor.name} any more. The sessions that it made stay.`,
      confirmText: "Revoke",
      destructive: true,
      onConfirm: () =>
        void solus.services.revoke(installation.organizationId, installation.id).then((message) => {
          if (message) setError(message);
          else onClose();
        }),
    });

  return (
    <Sheet title={service.name} onClose={onClose} dismissDisabled={isBusy}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <Fact label="From" value={service.organizationName} />
        <Fact label="Works for" value={isSponsor ? "You" : sponsor.name} />
        {service.callbackFailingSince ? (
          <View className="gap-1">
            <AppText className="text-sm text-foreground-muted">Callback</AppText>
            <AppText className="text-danger-foreground">{CALLBACK_FAILS_TEXT}.</AppText>
            <AppText className="text-sm text-foreground-muted">
              The failure started <RelativeTime timestamp={service.callbackFailingSince} />
            </AppText>
          </View>
        ) : null}
        <Fact
          label="Projects"
          value={serviceNamesText(installation.projects.map((project) => project.name))}
        />
        <Fact label="Hosts" value={serviceNamesText(installation.hosts.map((host) => host.label))} />
        {isSponsor ? (
          <>
            <Button
              label="Change the projects and hosts"
              tone="secondary"
              onPress={() => void openOnSolusCloud(serviceInstallUrl(consoleUrl, service.id))}
            />
            <ServiceLimits installation={installation} isBusy={isBusy} onSaved={onClose} />
          </>
        ) : (
          <>
            <Fact label="Limits" value={serviceLimitsText(installation.limits)} />
            <Fact
              label="Highest permission mode"
              value={PERMISSION_MODE_TEXT[installation.maxPermissionMode].label}
            />
            <Fact
              label="Trace"
              value={
                installation.canReadTrace ? "The service can read it" : "Not readable for the service"
              }
            />
          </>
        )}
        <LastRuns installationId={installation.id} />
        {error ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error}
          </AppText>
        ) : null}
        <Button label="Revoke" tone="danger" fullWidth disabled={isBusy} onPress={revoke} />
      </ScrollView>
    </Sheet>
  );
}

function LastRuns({ installationId }: { installationId: string }) {
  const view = useListened(solus.services.changes, () => solus.services.lastRuns(installationId));
  useEffect(() => void solus.services.loadLastRuns(installationId), [installationId]);
  return (
    <SettingsSection title="Last runs">
      {view.status === "loading" ? <Note>Loading the last runs…</Note> : null}
      {view.status === "failed" ? (
        <>
          <Note>{view.message}</Note>
          <SettingsRow
            icon="arrow.clockwise"
            label="Try again"
            onPress={() => void solus.services.loadLastRuns(installationId)}
          />
        </>
      ) : null}
      {view.status === "ready" && view.runs.length === 0 ? (
        <Note>The service started no work yet.</Note>
      ) : null}
      {view.status === "ready"
        ? view.runs.map((run) => (
            <View key={run.id} className="gap-1 px-4 py-3">
              <View className="flex-row items-center justify-between gap-3">
                <AppText className="shrink text-foreground">{RUN_STATUS_LABELS[run.status]}</AppText>
                <AppText className="text-sm text-foreground-muted">
                  <RelativeTime timestamp={run.createdAt} />
                </AppText>
              </View>
              {run.error?.detail ? (
                <AppText className="text-sm text-foreground-muted">{run.error.detail}</AppText>
              ) : null}
            </View>
          ))
        : null}
    </SettingsSection>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View className="gap-1">
      <AppText className="text-sm text-foreground-muted">{label}</AppText>
      <AppText className="text-foreground">{value}</AppText>
    </View>
  );
}

function ServiceLimits({
  installation,
  isBusy,
  onSaved,
}: {
  installation: ServiceInstallation;
  isBusy: boolean;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(() => serviceLimitsDraft(installation));
  const [error, setError] = useState<string | null>(null);

  const change = (patch: Partial<typeof draft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...patch }));
  };

  const save = async () => {
    const request = serviceLimitsChange(draft);
    if (!request) {
      setError(SERVICE_LIMITS_RULE);
      return;
    }
    const message = await solus.services.change(
      installation.organizationId,
      installation.id,
      request,
    );
    if (message) setError(message);
    else onSaved();
  };

  return (
    <View className="gap-5">
      {NUMBERS.map(({ key, label }) => (
        <View key={key} className="gap-2">
          <AppText className="text-sm text-foreground-muted">{label}</AppText>
          <AppTextInput
            accessibilityLabel={label}
            keyboardType="number-pad"
            editable={!isBusy}
            className="min-h-11 rounded-xl px-3 py-2"
            value={draft[key]}
            onChangeText={(value) => change({ [key]: value })}
          />
        </View>
      ))}
      <SettingsSection
        title="Highest permission mode"
        footer="A request of the service for a higher mode is refused."
      >
        {PERMISSION_MODES.map((mode) => (
          <SettingsRow
            key={mode}
            icon={draft.maxPermissionMode === mode ? "checkmark" : "circle"}
            label={PERMISSION_MODE_TEXT[mode].label}
            disabled={isBusy}
            onPress={() => change({ maxPermissionMode: mode })}
          />
        ))}
      </SettingsSection>
      <SettingsSection>
        <SettingsSwitchRow
          label="Read the trace of a run"
          subtitle="The trace has the input of each tool, so it can contain commands and the content of your files."
          value={draft.canReadTrace}
          disabled={isBusy}
          onValueChange={(canReadTrace) => change({ canReadTrace })}
        />
      </SettingsSection>
      {error ? (
        <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
          {error}
        </AppText>
      ) : null}
      <Button
        label={isBusy ? "Saving…" : "Save the limits"}
        tone="primary"
        fullWidth
        disabled={isBusy}
        onPress={() => void save()}
      />
    </View>
  );
}
