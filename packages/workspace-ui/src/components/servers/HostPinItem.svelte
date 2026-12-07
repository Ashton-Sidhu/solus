<script lang="ts">
  import { Pin } from "@lucide/svelte";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";

  let { hostId, label }: { hostId: string; label: string } = $props();
  const pinned = $derived(hostDisplay.has("pinned", hostId));
</script>

<DropdownMenu.Item aria-label={`${pinned ? "Unpin" : "Pin"} ${label}`} closeOnSelect={false} onSelect={() => hostDisplay.toggle("pinned", hostId)}>
  <Pin size={14} class={pinned ? "fill-current text-primary" : "text-muted-foreground"} />
</DropdownMenu.Item>
