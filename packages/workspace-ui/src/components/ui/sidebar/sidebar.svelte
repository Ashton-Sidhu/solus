<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";
  import { cn, type WithElementRef } from "@solus/workspace-ui/lib/utils";

  let {
    ref = $bindable(null),
    class: className,
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLDivElement>> & {
    children?: Snippet;
  } = $props();
</script>

<div
  bind:this={ref}
  data-slot="sidebar"
  class={cn(
    "flex h-full min-h-0 w-full flex-col bg-sidebar text-sidebar-foreground",
    className,
  )}
  {...restProps}
>
  {@render children?.()}
</div>
