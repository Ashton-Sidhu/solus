<script lang="ts">
  import type { HostAvailability } from "@solus/client-core/host-availability";
  import { hostAvailabilityStore } from "../../contexts";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import { availabilityOptions } from "./lib/host-availability-text";

  let { serverId, offersLocalOnly }: { serverId: string; offersLocalOnly: boolean } = $props();

  const availability = $derived(hostAvailabilityStore.availabilityOf(serverId));
  const changing = $derived(hostAvailabilityStore.changing?.serverId === serverId ? hostAvailabilityStore.changing.availability : null);
</script>

<SettingsSelect
  options={availabilityOptions(offersLocalOnly || availability === "local-only")}
  value={changing ?? availability ?? "reachable"}
  onSelect={(next: HostAvailability) => void hostAvailabilityStore.change(serverId, next)}
  disabled={!availability || changing !== null}
  ariaLabel="Availability"
/>
