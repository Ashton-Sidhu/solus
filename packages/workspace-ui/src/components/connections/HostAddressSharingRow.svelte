<script lang="ts">
  import { addressSharingText, canShareAddress } from "@solus/client-core/host-address-sharing";
  import { hostAvailabilityStore, hosts } from "../../contexts";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import { Switch } from "../ui/switch";

  let { serverId }: { serverId: string } = $props();

  const fact = $derived(hosts.get(serverId).addressSharing);
  const sharing = $derived(fact.state === "ready" ? fact.value : null);
  const isShared = $derived(sharing?.answer === "shared");
  const isChanging = $derived(hostAvailabilityStore.sharingServerId === serverId);
  const error = $derived(hostAvailabilityStore.sharingErrorFor(serverId) ?? sharing?.error ?? null);
</script>

<SettingsRow
  label="Share this computer's address"
  description={sharing ? addressSharingText(sharing) : "Reading this host…"}
  visible={fact.state !== "error"}
  testId="host-address-sharing"
>
  {#snippet control()}
    <Switch
      checked={isShared}
      disabled={!sharing || isChanging || (!isShared && !canShareAddress(sharing))}
      onclick={() => void hostAvailabilityStore.shareAddress(serverId, !isShared)}
      size="default"
      aria-label="Share this computer's address with your account"
    />
  {/snippet}
  {#snippet body()}
    {#if error}
      <p role="alert" class="text-chrome-dense text-pretty text-(--solus-status-error) select-text">{error}</p>
    {/if}
  {/snippet}
</SettingsRow>
