<script lang="ts">
  import { Laptop as LaptopIcon } from "@lucide/svelte";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import { hostIsCloud } from "../servers/lib/managed-host";
  import type { SidebarRowItemForm } from "./lib/sidebar-row-layout";
  import type { SidebarRowSampleHost } from "./lib/sidebar-row-preview";

  /** form, from `sidebarRowLayout`: wide follows the ladder below, full keeps
   *  the name at every width, compact is the mark alone with the name in its title.
   *  sample: a host the row layout editor's preview names in place of a connected one. */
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
  <!-- The ladder, in the sidebar list's container: the mark holds at every
       width, the name joins it from 18.75rem (300px) up. It leaves before the status
       word does (18rem), because below that the title needs the room more
       than the host does; the title attribute still names it. Hidden, never
       unmounted, so a resize costs no remount. The full form stays off the
       ladder and truncates instead. -->
  {#if form !== "compact"}
    <span class="min-w-0 truncate {form === 'full' ? '' : '@max-[18.75rem]:hidden'}">{label}</span>
  {/if}
</span>
