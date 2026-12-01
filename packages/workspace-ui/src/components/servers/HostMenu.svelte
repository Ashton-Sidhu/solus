<script lang="ts" generics="Machine extends { id: string; label: string }">
  /**
   * The machine a new or cloned project goes on. The caller fills and styles
   * the trigger, because the dialog header shows a chip and the new project
   * form shows the machine as one line of its preview.
   */
  import type { Snippet } from "svelte";
  import { Check as CheckIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";

  interface Props {
    machines: readonly Machine[];
    /** The machine the flow is bound to now. */
    currentId: string | null;
    open?: boolean;
    /** The modal's own layer, so the menu stacks above it. */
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
  <!-- Portalled into the same layer as the modal: the layer is its own
       stacking context at z-10010, so a menu left on `document.body` loses to
       it no matter how high its own z-index is. -->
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
