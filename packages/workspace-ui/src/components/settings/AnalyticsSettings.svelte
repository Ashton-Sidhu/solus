<script lang="ts">
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { analyticsSearchWords as searchWords } from "./lib/settings-search-data";
  import { getSettingsContext } from "../../contexts";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { Switch } from "../ui/switch";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import { hostLock } from "./policy/managed-setting.svelte";
  import { hosts } from "../../contexts/hosts/hosts.svelte";

  let { host, searchQuery = "" }: { host: { serverId: string; label: string } | undefined; searchQuery?: string } = $props();
  const settings = getSettingsContext();
  const deviceLock = $derived(hosts.device ? hostLock(hosts.device.id, "analyticsEnabled") : undefined);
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
  {#if host}
    {@const hostAnalytics = hostSettingsStore.configFor(host.serverId)?.analyticsEnabled}
    {@const hostError = hostSettingsStore.errorFor(host.serverId, "analyticsEnabled")}
    <SettingsRow
      label="Share anonymous analytics from {host.label}"
      bodyVisible={!!hostError}
      description="Applies to everyone who uses this host."
      managed={hostLock(host.serverId, "analyticsEnabled")}
    >
      {#snippet control()}
        <Switch
          checked={hostAnalytics === true}
          disabled={hostAnalytics === undefined || hostSettingsStore.isSaving(host.serverId, "analyticsEnabled")}
          onCheckedChange={(next) => void hostSettingsStore.update(host.serverId, { analyticsEnabled: next })}
          size="default"
          aria-label="Share anonymous analytics from {host.label}"
        />
      {/snippet}
      {#snippet body()}
        <p class="text-xs text-destructive" role="alert">{hostError}</p>
      {/snippet}
    </SettingsRow>
  {/if}
</SettingsSection>
