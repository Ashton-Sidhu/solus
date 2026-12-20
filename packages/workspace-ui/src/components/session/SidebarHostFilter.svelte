<script lang="ts">
  import { untrack } from "svelte";
  import { ChevronDown as ChevronDownIcon, ChevronUp as ChevronUpIcon, Server as ServerIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import type { ServerItem } from "../../contexts/connections/servers.store.svelte";
  import SidebarHostIcon from "./SidebarHostIcon.svelte";
  import { hostFilterLabel, type HostFilterChange } from "./lib/host-filter";

  interface Props {
    hosts: readonly ServerItem[];
    showsHost: (serverId: string) => boolean;
    onChange: (change: HostFilterChange) => void;
  }
  let { hosts, showsHost, onChange }: Props = $props();

  const shownHosts = $derived(hosts.filter((host) => showsHost(host.id)));
  const allShown = $derived(shownHosts.length === hosts.length);
  const label = $derived(hostFilterLabel(shownHosts.map((host) => host.label), hosts.length));
  let expanded = $state(untrack(() => !allShown));
</script>

<DropdownMenu.Separator class="shrink-0" />
<DropdownMenu.Item
  class="shrink-0"
  closeOnSelect={false}
  aria-expanded={expanded}
  data-testid="sidebar-host-filter-toggle"
  onSelect={() => (expanded = !expanded)}
>
  <ServerIcon size={14} class="shrink-0 text-muted-foreground" />
  <span class="min-w-0 flex-1 truncate">{label}</span>
  {#if expanded}
    <ChevronUpIcon size={13} class="shrink-0 text-muted-foreground" />
  {:else}
    <ChevronDownIcon size={13} class="shrink-0 text-muted-foreground" />
  {/if}
</DropdownMenu.Item>
{#if expanded}
  <div role="group" aria-label="Filter sessions by host" class="max-h-56 shrink-0 overflow-y-auto overscroll-contain">
    <DropdownMenu.CheckboxItem
      checked={allShown}
      indeterminate={!allShown && shownHosts.length > 0}
      closeOnSelect={false}
      onCheckedChange={(checked) => onChange({ allShown: checked })}
    >
      <span class="min-w-0 flex-1 truncate pr-4">All hosts</span>
    </DropdownMenu.CheckboxItem>
    {#each hosts as host (host.id)}
      <DropdownMenu.CheckboxItem
        checked={showsHost(host.id)}
        closeOnSelect={false}
        onCheckedChange={(checked) => onChange({ serverId: host.id, isShown: checked })}
      >
        <SidebarHostIcon {host} class="text-muted-foreground" />
        <span class="min-w-0 flex-1 truncate {host.local ? '' : 'pr-4'}">{host.label}</span>
        {#if host.local}
          <span class="mr-4 shrink-0 text-xs text-muted-foreground">This machine</span>
        {/if}
      </DropdownMenu.CheckboxItem>
    {/each}
  </div>
{/if}
