<script lang="ts">
  import { Laptop as LaptopIcon } from "@lucide/svelte";
  import type { ServerItem } from "../../contexts/connections/servers.store.svelte";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import { hostIsCloud } from "../servers/lib/managed-host";

  let { host, class: className = "" }: { host: ServerItem; class?: string } = $props();
</script>

{#if host.local}
  <LaptopIcon size={14} class="shrink-0 {className}" aria-hidden="true" />
{:else}
  <HostOperatingSystemIcon os={host.os} cloud={hostIsCloud(host)} size={14} class="shrink-0 {className}" />
{/if}
