<script lang="ts">
  import { Check as CheckIcon, Pin } from "@lucide/svelte";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";

  let { hostId, label, current = false }: { hostId: string; label: string; current?: boolean } = $props();
  const pinned = $derived(hostDisplay.has("pinned", hostId));
</script>

<div class="relative flex shrink-0 items-center">
  {#if current}
    <span aria-hidden="true" class="pointer-events-none absolute inset-0 flex items-center justify-center text-(--solus-accent) transition-opacity duration-[var(--duration-quick)] group-hover/host-row:opacity-0 group-has-[[data-highlighted]]/host-row:opacity-0">
      <CheckIcon size={14} />
    </span>
  {/if}
  <DropdownMenu.Item
    aria-label={`${pinned ? "Unpin" : "Pin"} ${label}`}
    closeOnSelect={false}
    onSelect={() => hostDisplay.toggle("pinned", hostId)}
    class="transition-opacity duration-[var(--duration-quick)] {pinned && !current ? '' : 'opacity-0 group-hover/host-row:opacity-100 group-has-[[data-highlighted]]/host-row:opacity-100'}"
  >
    <Pin size={14} class={pinned ? "fill-current text-primary" : "text-muted-foreground"} />
  </DropdownMenu.Item>
</div>
