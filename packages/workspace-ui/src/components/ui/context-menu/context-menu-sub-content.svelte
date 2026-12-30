<script lang="ts">
  import { ContextMenu as ContextMenuPrimitive } from "bits-ui";
  import { cn } from "@solus/workspace-ui/lib/utils.js";

  let {
    ref = $bindable(null),
    collisionPadding = 8,
    class: className,
    ...restProps
  }: ContextMenuPrimitive.SubContentProps = $props();
</script>

<ContextMenuPrimitive.SubContent
  bind:ref
  data-slot="context-menu-sub-content"
  {collisionPadding}
  oncontextmenu={(event) => event.preventDefault()}
  class={cn(
    "data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 text-popover-foreground menu-surface z-[10002] min-w-[150px] max-h-(--bits-menu-content-available-height) overflow-y-auto p-1.5 ring-0 duration-100 data-closed:overflow-hidden",
    className,
  )}
  {...restProps}
/>
