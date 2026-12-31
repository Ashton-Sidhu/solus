import { settingsDefinitions } from "@solus/client-core/settings-definitions";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { rawAudioPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { useHostDisplay } from "../../lib/use-host-display";
import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Alert } from "react-native";
import {
  type StaticScreenProps,
  useNavigation,
} from "@react-navigation/native";
import { hostRows } from "../layout/workspace/host-stores";
import { AGENT_AUTO_UPDATES_LABEL } from "@solus/client-core/provider-update-text";
import { organizationInsightsPagePath } from "@solus/contracts/organization-insights";
import { organizationServicesPagePath } from "@solus/contracts/services";
import { parseVoiceDictionary } from "@solus/contracts/voice-dictionary";
import { hostLockMessage, updatesLockMessage } from "@solus-mobile/features/policy/lib/policy-view";
import { useListened } from "@solus-mobile/app/app-context";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import * as Dialog from "../../components/ui/Dialog";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { SettingsScreen } from "./components/SettingsScreen";
import { ApplySettingsButton, ApplySettingsOverlay, type PageApply } from "./apply/ApplySettings";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { CloudAddressSetting } from "./CloudAddressSetting";
import { HostAccessSection } from "./hosts/HostAccessSection";
import { HostAccountsSection } from "./hosts/HostAccountsSection";
import { HostRoutesSection } from "./hosts/HostRoutesSection";
import { ReachedMachinesSection } from "./ReachedMachinesSection";
import { ServiceMachineSection } from "./hosts/ServiceMachineSection";
import { nearby, solus } from "../../runtime";
import { useHostConnection } from "@solus-mobile/features/hosts/use-host-api";
import { SYNC_STATE_LABELS } from "./settings-labels";

export function SettingsPage({
  title,
  apply,
  children,
  ...bar
}: Pick<React.ComponentProps<typeof SettingsScreen>, "menus" | "actions" | "guardBack" | "workspaceRoot"> & {
  title: string;
  apply?: PageApply;
  children: ReactNode;
}) {
  return (
    <SettingsScreen title={title} {...bar}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-5 pt-4 pb-12"
      >
        {children}
        {apply ? <ApplySettingsButton apply={apply} /> : null}
      </ScreenScrollView>
      {apply ? <ApplySettingsOverlay apply={apply} /> : null}
    </SettingsScreen>
  );
}

export function TextSetting(props: {
  label: string;
  value: string;
  hint?: string;
  save: (value: string) => void | Promise<void> | "saved" | "invalid";
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving,setSaving]=useState(false);
  return (
    <SettingsSection title={props.label}>
      {props.hint && (
        <AppText className="px-4 py-2 text-foreground-muted">
          {props.hint}
        </AppText>
      )}
      <AppTextInput
        accessibilityLabel={props.label}
        multiline
        autoCapitalize="none"
        className="mx-4 my-3 min-h-10 rounded-xl px-3 py-2"
        editable={!saving}
        value={draft ?? props.value}
        onChangeText={setDraft}
      />
      <SettingsRow
        icon="checkmark"
        label="Save"
        disabled={saving || draft === null || draft === props.value}
        onPress={async () => {
          if (draft === null || saving) return;
          setSaving(true);
          try {
            if(await props.save(draft)==="invalid")throw new Error("This value is not valid.");
            setDraft(null);
          } catch (error) {
            Alert.alert("Could not save", String(error));
          } finally {setSaving(false);}
        }}
      />
    </SettingsSection>
  );
}

export function InstructionSettings() {
  const settings = useListened(solus.personal.changes, solus.personal.current);
  return (
    <>
      {(
        [
          "extraInstructions",
          "delegationInstructions",
          "reviewGuideInstructions",
        ] as const
      ).map((key, index) => (
        <TextSetting
          key={key}
          label={
            [
              "Agent instructions",
              "Delegation instructions",
              "Review guide instructions",
            ][index]!
          }
          value={settings[key]}
          save={(value) => {
            if (solus.personal.set({ [key]: value }) === "invalid")
              throw new Error("Use at most 20,000 characters.");
          }}
        />
      ))}
      <SettingsSection>
        <SettingsSwitchRow
          label="Generate review guides when opening pull requests"
          value={settings.generatePrGuidesOnOpen}
          onValueChange={(generatePrGuidesOnOpen) =>
            solus.personal.set({ generatePrGuidesOnOpen })
          }
        />
      </SettingsSection>
    </>
  );
}

const VOICE_APPLY: PageApply = { listing: "voice" };

export function SolusVoice() {
  const rawAudio = useDevicePreference(solus.devicePreferences, rawAudioPreference) ?? false;
  const rows = useListened(hostRows.changes, hostRows.rows);
  const navigation=useNavigation();
  const { voiceDictionary } = useListened(
    solus.personal.changes,
    solus.personal.current,
  );
  return (
    <SettingsPage title="Voice" apply={VOICE_APPLY}>
      <SettingsSection title={settingsDefinitions["voice.section-microphone"].label}>
        <SettingsSwitchRow
          label={settingsDefinitions["voice.raw-audio"].label}
          subtitle={settingsDefinitions["voice.raw-audio"].description}
          value={rawAudio}
          onValueChange={(value) => solus.devicePreferences.set(rawAudioPreference, value)}
        />
      </SettingsSection>
      <TextSetting
        label="Dictation dictionary"
        hint="Enter one term per line. For alternate spellings, use Term = phrase | another phrase. Desktop and web dictation use this dictionary."
        value={voiceDictionary
          .map(
            (e) =>
              e.term + (e.aliases.length ? " = " + e.aliases.join(" | ") : ""),
          )
          .join("\n")}
        save={(text) =>
          solus.personal.set({ voiceDictionary: parseVoiceDictionary(text) })
        }
      />
    <SettingsSection title="Transcription models">{rows.filter((row) => row.readiness === "ready").map((row) => <SettingsRow key={row.hostId} label={row.label} icon="mic" onPress={() => navigation.navigate("SettingsVoiceModels", { environmentId: row.hostId })} />)}</SettingsSection>
    </SettingsPage>
  );
}

export function SolusAccount() {
  const account = useListened(solus.account.changes, () => solus.account.view);
  const sync = useListened(
    solus.accountSync.changes,
    solus.accountSync.current,
  );
  const settings = useListened(
    solus.accountSync.changes,
    solus.accountSync.currentSettings,
  );
  const homeHostId = useListened(solus.personal.changes, solus.personal.homeHostId);
  const homeHostLabel = useListened(hostRows.changes, () => (homeHostId ? hostRows.row(homeHostId)?.label ?? null : null));
  const accountDirectory = useListened(solus.account.changes, () => solus.account.directory);
  const insightsOrganizations =
    account.kind === "signed-in" && accountDirectory.kind === "loaded" ? accountDirectory.organizations : [];
  const run = (action: Promise<void>) =>
    void action.catch((reason) => Alert.alert("Solus account", String(reason)));
  return (
    <SettingsPage title="Solus Cloud">
      <SettingsSection title="Account">
        {account.kind === "signed-in" ? (
          <SettingsRow
            icon="person.crop.circle"
            label="Sign out"
            value={account.identity.name ?? account.identity.email}
            onPress={() =>
              Alert.alert("Sign out of Solus Cloud?", undefined, [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Sign out",
                  onPress: () => run(solus.account.signOut()),
                },
              ])
            }
          />
        ) : (
          <SettingsRow
            icon="person.crop.circle"
            label={
              account.kind === "signing-in"
                ? "Cancel sign-in"
                : "Sign in to Solus Cloud"
            }
            disabled={account.kind === "loading"}
            value={account.kind === "signed-out" ? account.message : undefined}
            onPress={() =>
              account.kind === "signing-in"
                ? solus.account.cancelSignIn()
                : run(solus.account.startSignIn())
            }
          />
        )}
        <CloudAddressSetting
          isSignedIn={account.kind === "signed-in"}
          disabled={account.kind !== "signed-out" && account.kind !== "signed-in"}
        />
      </SettingsSection>
      <HostAccountsSection />
      {account.kind === "signed-in" && insightsOrganizations.length > 0 ? (
        <SettingsSection
          title="Services"
          footer="The outside services that work for you. See and revoke them in the Solus console."
        >
          {insightsOrganizations.map((organization) => (
            <SettingsRow
              key={organization.organizationId}
              label={organization.name}
              icon="link"
              onPress={() =>
                void tryOpenExternalUrl(
                  new URL(organizationServicesPagePath(organization.organizationId), account.origin).toString(),
                ).then((opened) => {
                  if (!opened) Alert.alert("Could not open the services in your browser");
                })
              }
            />
          ))}
        </SettingsSection>
      ) : null}
      {account.kind === "signed-in" && insightsOrganizations.length > 0 ? (
        <SettingsSection title="Insights">
          {insightsOrganizations.map((organization) => (
            <SettingsRow
              key={organization.organizationId}
              label={organization.name}
              icon="chart.bar.xaxis"
              onPress={() =>
                void tryOpenExternalUrl(
                  new URL(organizationInsightsPagePath(organization.organizationId), account.origin).toString(),
                ).then((opened) => {
                  if (!opened) Alert.alert("Could not open Insights in your browser");
                })
              }
            />
          ))}
        </SettingsSection>
      ) : null}
      <SettingsSection title="Settings sync">
        <AppText className="px-4 py-3 text-foreground">
          {sync.state === "paused"
            ? SYNC_STATE_LABELS.paused
            : account.kind === "signed-in"
            ? sync.error?.message ??
              sync.error?.code ??
              SYNC_STATE_LABELS[sync.state]
            : homeHostLabel
              ? `Your settings are kept on ${homeHostLabel}. Sign in to use them on every host and device.`
              : "Your settings are kept on your host. Sign in to use them on every host and device."}
        </AppText>
        {sync.state === "paused" ? (
          <SettingsRow
            label="Sign in again"
            icon="person.crop.circle"
            disabled={account.kind === "loading" || account.kind === "signing-in"}
            onPress={() => run(solus.account.startSignIn())}
          />
        ) : (
          <SettingsRow
            label="Sync now"
            icon="arrow.clockwise"
            disabled={account.kind !== "signed-in" || sync.state === "loading"}
            onPress={() => run(solus.accountSync.syncNow())}
          />
        )}
      </SettingsSection>
      {settings.conflicts.map((c) => (
        <SettingsSection key={c.key} title={c.key}>
          <SettingsRow
            icon="iphone"
            label="Keep this device’s value"
            onPress={() =>
              solus.accountSync.settingsEngine.resolveConflict(
                c.key,
                "keep-mine",
              )
            }
          />
          <SettingsRow
            icon="cloud"
            label="Use synced value"
            onPress={() =>
              solus.accountSync.settingsEngine.resolveConflict(
                c.key,
                "take-theirs",
              )
            }
          />
        </SettingsSection>
      ))}
    </SettingsPage>
  );
}

function NameSetting(props: { title: string; value: string; initialValue: string; message?: string; save(name: string): Promise<void> }) {
  const [saving, setSaving] = useState(false);
  function edit() {
    Dialog.prompt({
      title: props.title,
      message: props.message,
      initialValue: props.initialValue,
      confirmText: "Save",
      onConfirm: (input) => {
        const name = input.trim();
        if (name === props.initialValue) return;
        setSaving(true);
        void props.save(name)
          .catch((error) => Alert.alert("Could not rename host", error instanceof Error ? error.message : String(error)))
          .finally(() => setSaving(false));
      },
    });
  }
  return <SettingsRow label={props.title} value={props.value} icon="pencil" disabled={saving} onPress={edit} />;
}

function HostNameSettings({ id, connected, label }: { id: string; connected: boolean; label?: string }) {
  const connection = useHostConnection(solus.connections, id);
  const capabilities = connection?.facts.value("capabilities");
  return <>
    {connected && connection && capabilities?.environmentName !== undefined &&
      connection.facts.value("serverInfo") && solus.connections.may(id, "host.admin") ? (
      <NameSetting
        title="Environment name"
        message="Leave empty to use the machine name."
        initialValue={capabilities.environmentName ?? ""}
        value={capabilities.environmentName ?? capabilities.name ?? ""}
        save={(name) => connection.api.environmentNameSet(name || null)}
      />
    ) : null}
    {label && solus.registry.canRename(id) ? (
      <NameSetting
        title={solus.registry.host(id)?.uplink?.kind === "cloud" ? "Organization label" : "Saved host label"}
        value={label}
        initialValue={label}
        save={(name) => solus.registry.rename(id, name)}
      />
    ) : null}
  </>;
}

const HOST_SETTING_IDS = [
  "host.continueSessionsAfterHostRestart",
  "host.agentAutoUpdates",
  "host.analyticsEnabled",
  "host.worktreeCleanupEnabled",
  "host.previewTunnelEnabled",
];

export function SolusHostDetail({
  route,
}: StaticScreenProps<{
  environmentId: string;
  pairCode?: "new";
}>) {
  const id = route.params.environmentId;
  const display = useHostDisplay();
  const nav = useNavigation();
  const host = useListened(hostRows.changes, () => hostRows.row(id));
  const uplink = solus.registry.host(id)?.uplink;
  const policies = useHostSettingsPolicies(id);
  const previewTunnelLock = hostLockMessage(policies, "previewTunnelEnabled");
  const updatesLock = updatesLockMessage(policies);
  const state = useListened(solus.hostSettings.changes, () =>
    solus.hostSettings.stateOf(id),
  );
  const isConnected = host?.readiness === "ready";
  const settings = isConnected && state.kind === "loaded" ? state.settings : null;
  useEffect(() => {
    if (isConnected) void solus.hostSettings.load(id);
  }, [id, isConnected]);
  return (
    <SettingsPage title={host?.label ?? "Environment"} apply={{ hostId: id, listing: HOST_SETTING_IDS }}>
      <SettingsSection title="On this device">
        <SettingsSwitchRow label="Pin host" icon="pin" value={display.pinned.includes(id)} onValueChange={() => display.toggle("pinned", id)} />
        <SettingsSwitchRow label="Hide host" icon="eye.slash" value={display.hidden.includes(id)} onValueChange={() => display.toggle("hidden", id)} />
      </SettingsSection>
      <SettingsSection title="Connection">
        <HostNameSettings id={id} connected={isConnected} label={host?.label} />
        <SettingsRow
          label="Reconnect"
          icon="arrow.clockwise"
          value={host?.address}
          onPress={() => solus.connections.retry(id)}
        />
        <SettingsRow
          label="Forget environment"
          icon="trash"
          onPress={() =>
            Alert.alert("Forget this environment?", host?.label, [
              { text: "Cancel", style: "cancel" },
              {
                text: "Forget",
                style: "destructive",
                onPress: () =>
                  void solus.registry
                    .forget(id)
                    .then(() => nearby.skipAutomaticPairing(id))
                    .then(() => nav.goBack())
                    .catch((e) =>
                      Alert.alert("Could not forget host", String(e)),
                    ),
              },
            ])
          }
        />
      </SettingsSection>
      <ServiceMachineSection hostId={id} />
      <HostRoutesSection hostId={id} />
      <HostAccessSection
        hostId={id}
        isConnected={isConnected}
        makeCode={route.params.pairCode === "new"}
      />
      <SettingsSection>
        <SettingsRow
          label="Sharing & access"
          icon="person.2"
          onPress={() => nav.navigate("SettingsSharingAccess", { environmentId: id })}
        />
      </SettingsSection>
      <ReachedMachinesSection hostId={id} />
      <SettingsSection title="Host settings">
        {!settings ? (
          <AppText className="px-4 py-3 text-foreground">
            {!isConnected
              ? "Reconnect to read host settings."
              : state.kind === "error"
                ? state.message
                : "Loading host settings…"}
          </AppText>
        ) : (
          (
            [
              [
                "continueSessionsAfterHostRestart",
                "Continue sessions after restart",
              ],
              ...(!uplink?.hasManagedCompute ? [["agentAutoUpdates", AGENT_AUTO_UPDATES_LABEL] as const] : []),
              ["analyticsEnabled", "Host analytics"],
              ...(settings.worktreeCleanupEnabled !== undefined ? [["worktreeCleanupEnabled", "Automatic worktree cleanup"] as const] : []),
            ] as const
          ).map(([key, label]) => (
            <SettingsSwitchRow
              key={key}
              label={label}
              subtitle={key === "agentAutoUpdates"
                ? updatesLock ?? "Active turns keep their version."
                : key === "worktreeCleanupEnabled"
                  ? state.kind === "loaded" && state.worktreeCleanupUnavailable
                    ? "Available on personal hosts that are not shared."
                    : "Remove clean, merged or unchanged worktrees. Keep their branches. Worktrees with local files stay and lose only installed packages and build caches."
                  : undefined}
              disabled={!solus.connections.may(id, "host.admin")
                || (key === "agentAutoUpdates" && !!updatesLock)
                || (key === "worktreeCleanupEnabled" && state.kind === "loaded" && !!state.worktreeCleanupUnavailable)}
              value={settings[key]}
              onValueChange={(value) =>
                void solus.hostSettings
                  .update(id, { [key]: value })
                  .catch((e) => Alert.alert("Could not update host", String(e)))
              }
            />
          ))
        )}
        {settings?.previewTunnelEnabled !== undefined ? (
          <SettingsSwitchRow
            label="Preview tunnel"
            subtitle={previewTunnelLock ?? "Allow desktop clients to forward loopback ports from this host."}
            disabled={!!previewTunnelLock || !solus.connections.may(id, "host.admin")}
            value={settings.previewTunnelEnabled}
            onValueChange={(previewTunnelEnabled) =>
              void solus.hostSettings
                .update(id, { previewTunnelEnabled })
                .catch((e) => Alert.alert("Could not update host", String(e)))
            }
          />
        ) : null}
      </SettingsSection>
    </SettingsPage>
  );
}

export function useHostSettingsPolicies(hostId: string) {
  const connection = useHostConnection(solus.connections, hostId);
  const subscribeToPolicy = useCallback((notify: () => void) => {
    if (!connection) return () => {};
    const stop = connection.facts.subscribe((key) => {
      if (key === "policy") notify();
    });
    connection.facts.ensure("policy");
    return stop;
  }, [connection]);
  return useSyncExternalStore(subscribeToPolicy, () => connection?.facts.value("policy"));
}
