<script lang="ts">
  import { hostAvailabilityStore, hosts } from "../../contexts";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import HostAvailabilitySelect from "./HostAvailabilitySelect.svelte";
  import HostAddressSharingRow from "./HostAddressSharingRow.svelte";
  import { availabilityDescription } from "./lib/host-availability-text";

  let { serverId, canChangeNetwork }: { serverId: string; canChangeNetwork: boolean } = $props();

  const availability = $derived(hostAvailabilityStore.availabilityOf(serverId));
  const changing = $derived(hostAvailabilityStore.changing?.serverId === serverId ? hostAvailabilityStore.changing.availability : null);
  const hasTailscaleHttps = $derived(!changing && hosts.get(serverId).serverInfoRecord?.tailscaleServe?.state === "active");
  const error = $derived(hostAvailabilityStore.errorFor(serverId));
  const mayConnect = $derived(hosts.get(serverId).me.may("host.admin"));
</script>

<SettingsSection label="Availability" description="Who can use this host, and if it syncs." visible={mayConnect}>
  <SettingsRow
    label="This host is"
    description={availability ? availabilityDescription(changing ?? availability, hostAvailabilityStore.isWaitingForSignIn(serverId), hasTailscaleHttps) : "Reading this host…"}
  >
    {#snippet control()}
      <HostAvailabilitySelect {serverId} offersLocalOnly={canChangeNetwork} />
    {/snippet}
  </SettingsRow>
  {#if availability && availability !== "local-only"}
    <HostAddressSharingRow {serverId} />
  {/if}
  {#if error}
    <p role="alert" class="text-workspace-chrome text-(--solus-status-error)">{error}</p>
  {/if}
</SettingsSection>
