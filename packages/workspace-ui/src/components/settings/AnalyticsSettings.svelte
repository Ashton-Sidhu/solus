<script lang="ts">
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { analyticsSearchWords as searchWords } from "./lib/settings-search-data";
  import { getSettingsContext } from "../../contexts";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { Switch } from "../ui/switch";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsMixedBadge from "./SettingsMixedBadge.svelte";
  import { hostLock } from "./policy/managed-setting.svelte";
  import { firstLock, scopedValue } from "./lib/settings-scope";
  import { hosts } from "../../contexts/hosts/hosts.svelte";

  let { scopedHosts, searchQuery = "" }: { scopedHosts: { serverId: string; label: string }[]; searchQuery?: string } = $props();
  const settings = getSettingsContext();
  const hostAnalytics = $derived(scopedValue(scopedHosts.map((host) => hostSettingsStore.configFor(host.serverId)?.analyticsEnabled)));
  const isHostAnalyticsBusy = $derived(scopedHosts.some((host) => !hostSettingsStore.configFor(host.serverId) || hostSettingsStore.isSaving(host.serverId, "analyticsEnabled")));
  const hostError = $derived(scopedHosts.map((host) => hostSettingsStore.errorFor(host.serverId, "analyticsEnabled")).find(Boolean) ?? "");
  const hostName = $derived(scopedHosts.length === 1 ? scopedHosts[0].label : "all servers");
  const deviceLock = $derived(hosts.device ? hostLock(hosts.device.id, "analyticsEnabled") : undefined);
  const hostAnalyticsLock = $derived(firstLock(scopedHosts.map((host) => hostLock(host.serverId, "analyticsEnabled"))));
  const matches = (words: string[]) => !searchQuery || words.some((word) => word.includes(searchQuery.toLowerCase()));
</script>

<SettingsSection {...settingsDefinitions["telemetry.section-usage-analytics"]} visible={matches(searchWords)}>
  <SettingsRow
    {...settingsDefinitions["telemetry.share-anonymous-analytics-from-this-device"]}
    description={settings.clientAnalyticsEnabled === null
      ? "Off until you choose. Saved on this device only."
      : "Anonymous usage data from this app. Saved on this device only."}
    managed={deviceLock}
  >
    {#snippet control()}
      <Switch
        checked={settings.clientAnalyticsEnabled === true}
        onCheckedChange={(next) => settings.setClientAnalyticsEnabled(next)}
        size="default"
        aria-label="Share anonymous analytics from this device"
      />
    {/snippet}
  </SettingsRow>
  {#if scopedHosts.length > 0}
    <SettingsRow
      label="Share anonymous analytics from {hostName}"
      bodyVisible={!!hostError}
      description="Applies to everyone who uses {scopedHosts.length === 1 ? 'this host' : 'these hosts'}."
      managed={hostAnalyticsLock}
    >
      {#snippet labelExtra()}
        {#if hostAnalytics.isMixed}<SettingsMixedBadge />{/if}
      {/snippet}
      {#snippet control()}
        <Switch
          checked={hostAnalytics.isMixed ? false : hostAnalytics.value === true}
          disabled={isHostAnalyticsBusy}
          onCheckedChange={(next) => { for (const host of scopedHosts) void hostSettingsStore.update(host.serverId, { analyticsEnabled: next }); }}
          size="default"
          aria-label="Share anonymous analytics from {hostName}"
        />
      {/snippet}
      {#snippet body()}
        <p class="text-xs text-destructive" role="alert">{hostError}</p>
      {/snippet}
    </SettingsRow>
  {/if}
</SettingsSection>
