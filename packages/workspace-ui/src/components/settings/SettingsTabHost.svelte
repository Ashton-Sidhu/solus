<script lang="ts">
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { hosts as hostDirectory } from "../../contexts";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { Switch } from "../ui/switch";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsMixedBadge from "./SettingsMixedBadge.svelte";
  import SettingsChooseServer from "./SettingsChooseServer.svelte";
  import RetentionSetting from "./RetentionSetting.svelte";
  import WebhookHostSettings from "../webhooks/WebhookHostSettings.svelte";
  import AppHostSettings from "../app/AppHostSettings.svelte";
  import { appHostSearchWords, retentionSearchWords, webhookHostSearchWords } from "./lib/settings-search-data";
  import { hostLock } from "./policy/managed-setting.svelte";
  import { firstLock, scopedValue } from "./lib/settings-scope";

  let { hosts, searchQuery = "" }: { hosts: { serverId: string; label: string }[]; searchQuery?: string } = $props();
  const serverIds = $derived(hosts.map((host) => host.serverId));
  const previewTunnels = $derived(serverIds.map((serverId) => hostSettingsStore.configFor(serverId)?.previewTunnelEnabled));
  const previewServerIds = $derived(serverIds.filter((_, index) => previewTunnels[index] !== undefined));
  const previewTunnel = $derived(scopedValue(previewTunnels));
  const isPreviewTunnelBusy = $derived(serverIds.some((serverId) => !hostSettingsStore.configFor(serverId) || hostSettingsStore.isSaving(serverId, "previewTunnelEnabled")));
  const previewTunnelLock = $derived(firstLock(serverIds.map((serverId) => hostLock(serverId, "previewTunnelEnabled"))));
  const previewTunnelError = $derived(serverIds.map((serverId) => hostSettingsStore.errorFor(serverId, "previewTunnelEnabled")).find(Boolean) ?? "");
  const mayAdminister = $derived(serverIds.every((serverId) => hostDirectory.get(serverId).me.may("host.admin")));
  const matches = (words: string[]) => !searchQuery || words.some((word) => word.includes(searchQuery.toLowerCase()));
</script>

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
          disabled={isPreviewTunnelBusy || !mayAdminister || !!previewTunnelLock}
          onCheckedChange={(next) => { for (const serverId of previewServerIds) void hostSettingsStore.update(serverId, { previewTunnelEnabled: next }); }}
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
    setting="archivedAutomationRetentionDays"
    {...settingsDefinitions["host.delete-archived-automations-after"]}
    inputLabel="Archived automation retention in days"
    managed={firstLock(serverIds.map((serverId) => hostLock(serverId, "archivedAutomationRetentionDays")))}
  />
  <RetentionSetting
    {serverIds}
    setting="unfiledRecordingRetentionDays"
    {...settingsDefinitions["host.delete-unfiled-recordings-after"]}
    inputLabel="Unfiled recording retention in days"
    managed={firstLock(serverIds.map((serverId) => hostLock(serverId, "unfiledRecordingRetentionDays")))}
  />
  <RetentionSetting
    {serverIds}
    setting="sessionRepositoryRetentionDays"
    {...settingsDefinitions["host.delete-session-copies-after"]}
    inputLabel="Session copy retention in days"
    managed={firstLock(serverIds.map((serverId) => hostLock(serverId, "sessionRepositoryRetentionDays")))}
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
