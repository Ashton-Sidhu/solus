<script lang="ts">
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { hosts as hostDirectory } from "../../contexts";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { Switch } from "../ui/switch";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import RetentionSetting from "./RetentionSetting.svelte";
  import WebhookHostSettings from "../webhooks/WebhookHostSettings.svelte";
  import AppHostSettings from "../app/AppHostSettings.svelte";
  import { appHostSearchWords, retentionSearchWords, webhookHostSearchWords } from "./lib/settings-search-data";
  import { hostLock } from "./policy/managed-setting.svelte";

  let { serverId, searchQuery = "" }: { serverId: string; searchQuery?: string } = $props();
  const previewTunnel = $derived(hostSettingsStore.configFor(serverId)?.previewTunnelEnabled);
  const isPreviewTunnelBusy = $derived(hostSettingsStore.isSaving(serverId, "previewTunnelEnabled"));
  const previewTunnelLock = $derived(hostLock(serverId, "previewTunnelEnabled"));
  const previewTunnelError = $derived(hostSettingsStore.errorFor(serverId, "previewTunnelEnabled"));
  const mayAdminister = $derived(hostDirectory.get(serverId).me.may("host.admin"));
  const matches = (words: string[]) => !searchQuery || words.some((word) => word.includes(searchQuery.toLowerCase()));
</script>

{#if previewTunnel !== undefined}
  <SettingsSection label="Remote previews" visible={matches(["remote", "preview", "tunnel", "forward", "port"])}>
    <SettingsRow
      label="Preview tunnel"
      description="Allow desktop clients to forward loopback ports from this host."
      managed={previewTunnelLock}
      bodyVisible={!!previewTunnelError}
    >
      {#snippet control()}
        <Switch
          checked={previewTunnel}
          disabled={isPreviewTunnelBusy || !mayAdminister || !!previewTunnelLock}
          onCheckedChange={(next) => void hostSettingsStore.update(serverId, { previewTunnelEnabled: next })}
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
    {serverId}
    setting="archivedAutomationRetentionDays"
    {...settingsDefinitions["host.delete-archived-automations-after"]}
    inputLabel="Archived automation retention in days"
    managed={hostLock(serverId, "archivedAutomationRetentionDays")}
  />
  <RetentionSetting
    {serverId}
    setting="unfiledRecordingRetentionDays"
    {...settingsDefinitions["host.delete-unfiled-recordings-after"]}
    inputLabel="Unfiled recording retention in days"
    managed={hostLock(serverId, "unfiledRecordingRetentionDays")}
  />
  <RetentionSetting
    {serverId}
    setting="sessionRepositoryRetentionDays"
    {...settingsDefinitions["host.delete-session-copies-after"]}
    inputLabel="Session copy retention in days"
    managed={hostLock(serverId, "sessionRepositoryRetentionDays")}
  />
</SettingsSection>

<WebhookHostSettings {serverId} visible={matches(webhookHostSearchWords)} />
{#key serverId}
  <AppHostSettings {serverId} visible={matches(appHostSearchWords)} />
{/key}
