<script lang="ts">
  import { NOTIFICATION_ALERTS, NOTIFICATION_CHANNELS, NOTIFICATION_GROUPS } from "@solus/contracts/notifications";
  import { NOTIFICATION_ALERT_COPY, NOTIFICATION_CHANNEL_COPY, NOTIFICATION_GROUP_COPY } from "@solus/client-core/notifications/presentation";
  import { settingMatches } from "@solus/client-core/settings-search";
  import { getSettingsContext } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import { Switch } from "../ui/switch";
  import { BrowserNotificationPermission } from "./lib/browser-notification-permission.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsSelect from "./SettingsSelect.svelte";

  interface Props {
    searchQuery?: string;
  }

  let { searchQuery = "" }: Props = $props();

  const settings = getSettingsContext();
  const browserPermission = new BrowserNotificationPermission();

  const channels = $derived(NOTIFICATION_CHANNELS.filter((channel) => settingMatches(searchQuery, NOTIFICATION_CHANNEL_COPY[channel])));
  const groups = $derived(NOTIFICATION_GROUPS.filter((group) => settingMatches(searchQuery, NOTIFICATION_GROUP_COPY[group])));
  const hasNoChannel = $derived(!Object.values(settings.notifications.channels).includes(true));
  const levelOptions = NOTIFICATION_ALERTS.map((value) => ({ value, label: NOTIFICATION_ALERT_COPY[value].label }));
</script>

<SettingsSection
  label="Channels"
  description="How Solus alerts you. These switches apply to all notifications."
  visible={channels.length > 0}
>
  {#each channels as channel (channel)}
    {@const { label, description } = NOTIFICATION_CHANNEL_COPY[channel]}
    {@const isOn = settings.notifications.channels[channel]}
    <SettingsRow
      {label}
      description={channel === "system" ? browserPermission.systemAlertDescription(isOn, description) : description}
    >
      {#snippet control()}
        {#if channel === "system" && isOn && browserPermission.state === "default"}
          <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void browserPermission.request()}>Allow</Button>
        {/if}
        <Switch
          checked={isOn}
          onCheckedChange={(enabled) => {
            settings.setNotificationChannel(channel, enabled);
            if (channel === "system" && enabled) void browserPermission.request();
            requestInputFocus();
          }}
          aria-label={label}
        />
      {/snippet}
    </SettingsRow>
  {/each}
</SettingsSection>

<SettingsSection
  label="Alerts"
  description={hasNoChannel
    ? "All channels are off. No notification alerts you."
    : "Loud: toast, sound, and system alert. Quiet: toast only. Off: the Inbox only."}
  visible={groups.length > 0}
>
  {#each groups as group (group)}
    {@const { label, description } = NOTIFICATION_GROUP_COPY[group]}
    <SettingsRow {label} {description}>
      {#snippet control()}
        <SettingsSelect
          options={levelOptions}
          value={settings.notifications.levels[group]}
          onSelect={(level) => settings.setNotificationLevel(group, level)}
          ariaLabel="{label} alert"
        />
      {/snippet}
    </SettingsRow>
  {/each}
</SettingsSection>

{#if channels.length + groups.length === 0}
  <div class="py-8 text-center text-workspace-chrome text-(--solus-text-tertiary)">
    No settings match your search
  </div>
{/if}
