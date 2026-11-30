<script lang="ts">
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { analyticsSearchWords as searchWords } from "./lib/settings-search-data";
  /** Anonymous usage analytics, on the Telemetry page with the rest of the data
   *  Solus sends out. Two emitters, two choices: this app's own (a device
   *  setting that never syncs) and the selected host's server (a host setting).
   *  Neither changes the other. */
  import { getSettingsContext } from "../../contexts";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { Switch } from "../ui/switch";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsMixedBadge from "./SettingsMixedBadge.svelte";
  import { hostLock } from "./policy/managed-setting.svelte";
  import { firstLock, scopedValue } from "./lib/settings-scope";
  import { hosts } from "../../contexts/hosts/hosts.svelte";

  /** The servers in the Settings host scope, the primary first (docs/plans/settings-scope.md). */
  let { scopedHosts, searchQuery = "" }: { scopedHosts: { serverId: string; label: string }[]; searchQuery?: string } = $props();
  const settings = getSettingsContext();
  const hostStates = $derived(scopedHosts.map((host) => hostSettingsStore.states.get(host.serverId)));
  const hostAnalytics = $derived(scopedValue(hostStates.map((state) => state?.analyticsEnabled)));
  const hostError = $derived(hostStates.find((state) => state?.error)?.error ?? "");
  const hostName = $derived(scopedHosts.length === 1 ? scopedHosts[0].label : "all servers");
  // `analyticsEnabled` covers the host and the desktop app on that machine (plans/030 §4.4).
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
      description="Anonymous usage data from the Solus server on {scopedHosts.length === 1 ? 'this host' : 'each server'}. Applies to everyone who uses it."
      managed={hostAnalyticsLock}
    >
      {#snippet labelExtra()}
        {#if hostAnalytics.isMixed}<SettingsMixedBadge />{/if}
      {/snippet}
      {#snippet control()}
        <Switch
          checked={hostAnalytics.isMixed ? false : hostAnalytics.value === true}
          disabled={hostStates.some((state) => !state || state.saving)}
          onCheckedChange={(next) => { for (const host of scopedHosts) void hostSettingsStore.setHostAnalyticsEnabled(host.serverId, next); }}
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
