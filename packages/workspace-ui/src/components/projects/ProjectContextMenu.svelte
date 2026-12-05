<script lang="ts">
  import { PanelRight as OpenIcon, Trash2 as DeleteIcon } from "@lucide/svelte";
  import * as ContextMenu from "../ui/context-menu";

  interface Props {
    x: number;
    y: number;
    onOpen: () => void;
    onDelete: (() => void) | null;
    onClose: () => void;
  }
  let { x, y, onOpen, onDelete, onClose }: Props = $props();

  function select(action: () => void) {
    onClose();
    action();
  }
</script>

<ContextMenu.Root onOpenChange={(open) => { if (!open) onClose(); }}>
  <ContextMenu.PointTrigger {x} {y} />
  <ContextMenu.Content class="min-w-48">
    <ContextMenu.Item onSelect={() => select(onOpen)}>
      <OpenIcon />
      Open project
    </ContextMenu.Item>
    {#if onDelete}
      {@const deleteProject = onDelete}
      <ContextMenu.Separator />
      <ContextMenu.Item variant="destructive" onSelect={() => select(deleteProject)}>
        <DeleteIcon />
        Delete project
      </ContextMenu.Item>
    {/if}
  </ContextMenu.Content>
</ContextMenu.Root>
