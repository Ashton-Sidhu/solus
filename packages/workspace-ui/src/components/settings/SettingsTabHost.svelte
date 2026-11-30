<script lang="ts">
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  /** The hosts' own settings: they apply to all work on those machines and to
   *  everyone who uses them. Choosing another host here changes none of your
   *  personal settings. Its analytics consent is on Telemetry. With all servers
   *  in scope, each control shows Mixed when the servers differ, and a change
   *  sets every server (docs/plans/settings-scope.md). */
  import { hosts as hostDirectory } from "../../contexts";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { Switch } from "../ui/switch";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsMixedBadge from "./SettingsMixedBadge.svelte";
  import SettingsChooseServer from "./SettingsChooseServer.svelte";
  import RetentionSetting from "./RetentionSetting.svelte";
  import SessionCloudSyncSetting from "./SessionCloudSyncSetting.svelte";
  import WebhookHostSettings from "../webhooks/WebhookHostSettings.svelte";
  import AppHostSettings from "../app/AppHostSettings.svelte";
  import { appHostSearchWords, retentionSearchWords, webhookHostSearchWords } from "./lib/settings-search-data";
  import { hostLock } from "./policy/managed-setting.svelte";
  import { firstLock, scopedValue } from "./lib/settings-scope";
  import { automationRetentionStore, recordingRetentionStore } from "../../contexts/hosts/host-retention.store.svelte";

  /** The servers in the Settings host scope, the primary first. */
  let { hosts, searchQuery = "" }: { hosts: { serverId: string; label: string }[]; searchQuery?: string } = $props();
  const serverIds = $derived(hosts.map((host) => host.serverId));
  const states = $derived(serverIds.map((serverId) => hostSettingsStore.states.get(serverId)));
  /** An older host has no preview tunnel setting: the switch covers the others. */
  const previewServerIds = $derived(serverIds.filter((_, index) => states[index]?.previewTunnelEnabled !== undefined));
  const previewTunnel = $derived(scopedValue(states.map((state) => state?.previewTunnelEnabled)));
  const previewTunnelLock = $derived(firstLock(serverIds.map((serverId) => hostLock(serverId, "previewTunnelEnabled"))));
  const previewTunnelError = $derived(states.find((state) => state?.error)?.error ?? "");
  const mayAdminister = $derived(serverIds.every((serverId) => hostDirectory.get(serverId).me.may("host.admin")));
  const matches = (words: string[]) => !searchQuery || words.some((word) => word.includes(searchQuery.toLowerCase()));
</script>

<SettingsSection label="Cloud sessions" description="Control what this host saves to your account." visible={matches(["cloud", "sessions", "sync", "conversation"])}>
  <SessionCloudSyncSetting {serverIds} />
</SettingsSection>

{#if previewTunnel.value !== undefined}
  <SettingsSection label="Remote previews" visible={matches(["remote", "preview", "tunnel", "forward", "port"])}>
    <SettingsRow
      label="Preview tunnel"
      description="Allow desktop clients to forward loopback ports from this host."
      managed={previewTunnelLock}
      bodyVisible={!!previewTunnelError}
    >
      {#snippet labelExtra()}
        {#if previewTunnel.isMixed}<SettingsMixedBadge />{/if}
      {/snippet}
      {#snippet control()}
        <Switch
          checked={previewTunnel.isMixed ? false : previewTunnel.value === true}
          disabled={states.some((state) => !state || state.saving) || !mayAdminister || !!previewTunnelLock}
          onCheckedChange={(next) => { for (const serverId of previewServerIds) void hostSettingsStore.setPreviewTunnelEnabled(serverId, next); }}
          aria-label="Preview tunnel"
        />
      {/snippet}
      {#snippet body()}
        <p class="text-xs text-destructive" role="alert">{previewTunnelError}</p>
      {/snippet}
    </SettingsRow>
  </SettingsSection>
{/if}

<SettingsSection {...settingsDefinitions["host.section-retention"]} visible={matches(retentionSearchWords)}>
  <RetentionSetting
    {serverIds}
    store={automationRetentionStore}
    {...settingsDefinitions["host.delete-archived-automations-after"]}
    inputLabel="Archived automation retention in days"
    managed={firstLock(serverIds.map((serverId) => hostLock(serverId, "archivedAutomationRetentionDays")))}
  />
  <RetentionSetting
    {serverIds}
    store={recordingRetentionStore}
    {...settingsDefinitions["host.delete-unfiled-recordings-after"]}
    inputLabel="Unfiled recording retention in days"
    managed={firstLock(serverIds.map((serverId) => hostLock(serverId, "unfiledRecordingRetentionDays")))}
  />
</SettingsSection>

<WebhookHostSettings {serverIds} visible={matches(webhookHostSearchWords)} />
{#if hosts.length === 1}
  {#key hosts[0].serverId}
    <AppHostSettings serverId={hosts[0].serverId} visible={matches(appHostSearchWords)} />
  {/key}
{:else}
  <SettingsSection label="Published apps" visible={matches(appHostSearchWords)}>
    <SettingsChooseServer {hosts} message="Published apps and their Tailscale key belong to one server. Choose one server to set them up." />
  </SettingsSection>
{/if}
