<script lang="ts">
  import { Laptop as LaptopIcon } from "@lucide/svelte";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import { hostIsCloud } from "../servers/lib/managed-host";
  import type { SidebarRowItemForm } from "./lib/sidebar-row-layout";
  import type { SidebarRowSampleHost } from "./lib/sidebar-row-preview";

  let {
    serverId,
    sample = null,
    lastRun = false,
    form = "wide",
    class: className = "",
  }: { serverId?: string | null; sample?: SidebarRowSampleHost | null; lastRun?: boolean; form?: SidebarRowItemForm | null; class?: string } = $props();
  const host = $derived(serversStore.hostFor(serverId));
  const label = $derived(sample?.label ?? (host?.local || !host ? "Local" : host.label));
</script>

<span class="flex min-w-0 max-w-[45%] items-center gap-1 text-chrome-dense text-muted-foreground {className}" title={lastRun ? `Last ran on ${label}` : label}>
  {#if sample && (sample.os || sample.cloud)}
    <HostOperatingSystemIcon os={sample.os} cloud={sample.cloud} size={12} class="size-3 shrink-0" />
  {:else if !sample && host && !host.local}
    <HostOperatingSystemIcon os={"os" in host ? host.os : undefined} cloud={hostIsCloud(host)} size={12} class="size-3 shrink-0" />
  {:else}
    <LaptopIcon size={12} class="size-3 shrink-0" />
  {/if}
  {#if form !== "compact"}
    <span class="min-w-0 truncate {form === 'full' ? '' : '@max-[18.75rem]:hidden'}">{label}</span>
  {/if}
</span>
