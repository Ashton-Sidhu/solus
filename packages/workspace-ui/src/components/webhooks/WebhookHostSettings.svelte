<script lang="ts">
  import { untrack } from "svelte";
  import { webhooksStore } from "../../contexts/webhooks/webhooks.store.svelte";
  import { applySettingsStore } from "../settings/apply-settings.store.svelte";
  import { Switch } from "../ui/switch";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";

  let { serverId, visible = true }: { serverId: string; visible?: boolean } = $props();

  $effect(() => untrack(() => webhooksStore.watch()));
  $effect(() => {
    const hostId = serverId;
    untrack(() => webhooksStore.showSettings(hostId));
  });

  // Null until the host is linked to Solus Cloud, which holds the requests.
  const holds = $derived(webhooksStore.hostSettings.get(serverId)?.holdWhileOffline ?? null);
  let isSaving = $state(false);
  let error = $state("");

  async function save(hold: boolean) {
    if (isSaving) return;
    isSaving = true;
    error = "";
    const hostId = serverId;
    const before = holds;
    try {
      await webhooksStore.saveHostSettings(hostId, { holdWhileOffline: hold });
      applySettingsStore.record({ hostId }, { webhookHold: before }, { webhookHold: hold });
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "Could not save the setting.";
    } finally {
      isSaving = false;
    }
  }
</script>

<SettingsSection label="Webhooks" visible={visible && holds !== null}>
  <SettingsRow
    label="Hold webhooks while offline"
    description={error || "Solus Cloud holds requests for up to 24 hours while this host is offline. Off: requests fail, and held ones are deleted."}
  >
    {#snippet control()}
      <Switch
        checked={holds === true}
        disabled={isSaving}
        aria-label="Hold webhooks while offline"
        onCheckedChange={(hold) => void save(hold)}
      />
    {/snippet}
  </SettingsRow>
</SettingsSection>
