<script lang="ts">
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import type { Snippet } from "svelte";
  import { Check as CheckIcon } from "@lucide/svelte";
  import { serversStore, type ServerItem } from "../../contexts";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import HostPinItem from "./HostPinItem.svelte";
  import HostRowContent from "./HostRowContent.svelte";
  import { hostRowOf } from "./lib/host-row";

  interface Props {
    machines: readonly ServerItem[];
    currentId: string | null;
    open?: boolean;
    layerEl: HTMLElement | null;
    onSelect: (machine: ServerItem) => void;
    triggerClass: string;
    triggerLabel: string;
    children: Snippet;
  }

  let {
    machines,
    currentId,
    open = $bindable(false),
    layerEl,
    onSelect,
    triggerClass,
    triggerLabel,
    children,
  }: Props = $props();
</script>

<DropdownMenu.Root bind:open>
  <DropdownMenu.Trigger class={triggerClass} aria-label={triggerLabel}>
    {@render children()}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content
    portalProps={{ to: layerEl ?? undefined }}
    side="bottom"
    align="end"
    sideOffset={6}
    class="w-[min(15rem,calc(100vw-2rem))]"
  >
    <DropdownMenu.Label>Run on</DropdownMenu.Label>
    {#each hostDisplay.rows(machines, (host) => host.id) as machine (machine.id)}
      {@const bound = machine.id === currentId}
      <div class="flex items-center">
        <DropdownMenu.Item class="min-w-0 flex-1" data-menu-current={bound ? "" : undefined} onSelect={() => onSelect(machine)}>
          <HostRowContent row={hostRowOf(machine, serversStore)} />
          <CheckIcon size={12} class="shrink-0 text-primary {bound ? '' : 'opacity-0'}" />
        </DropdownMenu.Item>
        <HostPinItem hostId={machine.id} label={machine.label} />
      </div>
    {/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
