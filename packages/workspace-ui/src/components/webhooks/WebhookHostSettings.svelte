<script lang="ts">
  /** The hosts' webhook settings (docs/plans/webhooks.md §2.3): for a linked
   *  host, whether Solus Cloud holds requests while it is offline. With several
   *  servers in the Settings scope, the switch covers the linked ones and sets
   *  each (docs/plans/settings-scope.md). Each webhook chooses its own
   *  addresses (docs/webhooks.md); the host's own address is set in Settings →
   *  Sharing & access. */
  import { untrack } from "svelte";
  import { webhooksStore } from "../../contexts/webhooks/webhooks.store.svelte";
  import { Switch } from "../ui/switch";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import SettingsMixedBadge from "../settings/SettingsMixedBadge.svelte";
  import { scopedValue } from "../settings/lib/settings-scope";

  let { serverIds, visible = true }: { serverIds: string[]; visible?: boolean } = $props();

  $effect(() => untrack(() => webhooksStore.watch()));
  $effect(() => {
    const hostIds = serverIds;
    untrack(() => { for (const serverId of hostIds) webhooksStore.showSettings(serverId); });
  });

  /** Only a linked host has the setting: its value is null on any other. */
  const linkedIds = $derived(serverIds.filter((serverId) => (webhooksStore.hostSettings.get(serverId)?.holdWhileOffline ?? null) !== null));
  const shown = $derived(scopedValue(linkedIds.map((serverId) => webhooksStore.hostSettings.get(serverId)?.holdWhileOffline ?? undefined)));
  let isSaving = $state(false);
  let error = $state("");

  async function save(hold: boolean) {
    if (isSaving) return;
    isSaving = true;
    error = "";
    try {
      await Promise.all(linkedIds.map((serverId) => webhooksStore.saveHostSettings(serverId, { holdWhileOffline: hold })));
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "Could not save the setting.";
    } finally {
      isSaving = false;
    }
  }
</script>

<SettingsSection label="Webhooks" visible={visible && linkedIds.length > 0}>
  <SettingsRow
    label="Hold webhooks while offline"
    description={error || "Solus Cloud keeps requests for up to 24 hours while this host is offline, and sends them when it is online again. Off: requests fail, and Solus Cloud deletes the requests it holds."}
  >
    {#snippet labelExtra()}
      {#if shown.isMixed}<SettingsMixedBadge />{/if}
    {/snippet}
    {#snippet control()}
      <Switch
        checked={shown.isMixed ? false : shown.value === true}
        disabled={isSaving}
        aria-label="Hold webhooks while offline"
        onCheckedChange={(hold) => void save(hold)}
      />
    {/snippet}
  </SettingsRow>
</SettingsSection>
