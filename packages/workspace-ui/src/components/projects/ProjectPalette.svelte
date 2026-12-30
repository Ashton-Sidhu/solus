<script lang="ts">
  import type { Snippet } from "svelte";
  import { Dialog } from "bits-ui";
  import { Search } from "@lucide/svelte";
  import * as Command from "../ui/command";

  let { title, query = $bindable(""), onOpenChange, oninputcapture, children }: {
    title: string;
    query?: string;
    onOpenChange: (open: boolean) => void;
    oninputcapture?: (event: Event & { currentTarget: HTMLInputElement }) => void;
    children: Snippet;
  } = $props();
</script>

<Dialog.Root open={true} {onOpenChange}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10020] modal-backdrop" />
    <Dialog.Content data-solus-ui aria-describedby={undefined}
      class="fixed left-1/2 top-[12vh] z-[10020] flex max-h-[60dvh] w-[clamp(22rem,56vw,38.75rem)] max-w-[calc(100vw-3rem)] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-(--solus-popover-border) bg-(--solus-popover-bg) text-menu text-popover-foreground shadow-[shadow:var(--solus-popover-shadow)]">
      <Command.Root shouldFilter={false} label={title} class="min-h-0">
        <div class="flex h-[3.3125rem] shrink-0 items-center gap-3 border-b border-(--solus-menu-hairline) px-5">
          <Search size={15} class="shrink-0 text-muted-foreground" />
          <Dialog.Title class="shrink-0 font-medium">{title}</Dialog.Title>
          <Command.Input bind:value={query} {oninputcapture} placeholder="Search projects…" aria-label="Search projects" class="min-w-0 flex-1" />
        </div>
        <Command.List class="min-h-0 max-h-[26rem] overscroll-contain p-2 [&_[data-slot=command-item]]:min-h-[2.625rem] [&_[data-slot=command-item]]:gap-3 [&_[data-slot=command-item]]:px-3 [&_[data-slot=command-item]]:text-menu">
          {@render children()}
        </Command.List>
      </Command.Root>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
