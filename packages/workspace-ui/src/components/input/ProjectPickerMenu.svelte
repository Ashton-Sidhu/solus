<script lang="ts">
  import type { ComponentProps, Snippet } from "svelte";
  import * as Command from "../ui/command";
  import * as Popover from "../ui/popover";
  import { MenuSearch } from "../ui/menu";

  let {
    query = $bindable(""), ref = $bindable(null), placeholder = "Search projects", wide = false, children, ...popover
  }: Omit<ComponentProps<typeof Popover.Content>, "children" | "ref"> & {
    query?: string;
    ref?: HTMLDivElement | null;
    placeholder?: string;
    wide?: boolean;
    children: Snippet;
  } = $props();
</script>

<Popover.Content data-solus-ui sideOffset={6} collisionPadding={8} align="start" {...popover}
  class="menu-surface z-[10002] {wide ? 'w-[min(32rem,calc(100vw-2rem))]' : 'w-[min(288px,calc(100vw-1rem))]'} gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome lg:text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0 [&_.menu-row]:text-workspace-chrome [&_[data-slot=command-input]]:text-workspace-chrome">
  <Command.Root bind:ref shouldFilter={false} label={placeholder}>
    <MenuSearch bind:value={query} {placeholder} />
    <Command.List class="max-h-[min(256px,60dvh)] overflow-y-auto p-1.5">
      {@render children()}
    </Command.List>
  </Command.Root>
</Popover.Content>
