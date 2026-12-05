<script lang="ts" generics="Machine extends { id: string; label: string }">
  import type { Snippet } from "svelte";
  import { Check as CheckIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";

  interface Props {
    machines: readonly Machine[];
    currentId: string | null;
    open?: boolean;
    layerEl: HTMLElement | null;
    onSelect: (machine: Machine) => void;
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
    class="w-[11.5rem]"
  >
    <DropdownMenu.Label>Run on</DropdownMenu.Label>
    {#each machines as machine (machine.id)}
      {@const bound = machine.id === currentId}
      <DropdownMenu.Item data-menu-current={bound ? "" : undefined} onSelect={() => onSelect(machine)}>
        <CheckIcon size={12} class="shrink-0 text-primary {bound ? '' : 'opacity-0'}" />
        <span class="min-w-0 flex-1 truncate">{machine.label}</span>
      </DropdownMenu.Item>
    {/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
