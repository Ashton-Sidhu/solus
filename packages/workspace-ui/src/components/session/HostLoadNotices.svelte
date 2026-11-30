<script lang="ts">
  import { TriangleAlert as WarningIcon, X } from "@lucide/svelte";
  import type { HostLoadHide } from "@solus/client-core/host-load-notice";
  import {
    hostLoadNoticesStore,
    type HostLoadNoticeEntry,
  } from "../../contexts/hosts/host-load-notices.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import * as Popover from "../ui/popover";

  // One notice for each strained host (docs/host-load-warnings.md).
  const notices = $derived(hostLoadNoticesStore.notices);
  let openHostId = $state<string | null>(null);

  function hide(entry: HostLoadNoticeEntry, choice: HostLoadHide): void {
    openHostId = null;
    hostLoadNoticesStore.hide(entry, choice);
    requestInputFocus();
  }
</script>

{#if notices.length > 0}
  <div class="flex shrink-0 flex-col gap-1.5 px-3.5 pb-3" data-testid="host-load-notices">
    {#each notices as entry (entry.hostId)}
      <Popover.Root
        open={openHostId === entry.hostId}
        onOpenChange={(next) => { openHostId = next ? entry.hostId : null; if (!next) requestInputFocus(); }}
      >
        <div class="group/host-load relative">
          <Popover.Trigger>
            {#snippet child({ props })}
              <Button
                {...props}
                variant="outline"
                size="sm"
                data-host-load={entry.hostId}
                class="w-full min-w-0 justify-start overflow-hidden pe-8 text-workspace-chrome any-pointer-coarse:h-11 any-pointer-coarse:pe-12"
              >
                <WarningIcon class="size-4 text-(--warning)" aria-hidden="true" />
                <span class="min-w-0 truncate">{entry.title}</span>
              </Button>
            {/snippet}
          </Popover.Trigger>
          <Button
            variant="ghost"
            size="icon-xs"
            class="absolute inset-y-0 inset-e-0.5 my-auto text-muted-foreground not-any-pointer-coarse:pointer-fine:opacity-0 group-hover/host-load:opacity-100 group-focus-within/host-load:opacity-100 any-pointer-coarse:size-11"
            aria-label={`Dismiss “${entry.title}” until it clears`}
            onclick={() => hide(entry, "untilClear")}
          >
            <X class="size-4" aria-hidden="true" />
          </Button>
        </div>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          class="z-[10002] w-[min(20rem,calc(100vw-2rem))] gap-2 rounded-2xl border-[0.0313rem] border-(--solus-popover-border) bg-(--solus-popover-bg) p-3.5 text-xs lg:text-xs text-(--solus-text-secondary) shadow-[shadow:var(--solus-popover-shadow)] ring-0"
        >
          <Popover.Title class="text-sm font-medium text-(--solus-text-primary)">{entry.title}</Popover.Title>
          <Popover.Description class="text-xs leading-[1.4] text-(--solus-text-secondary)">{entry.description}</Popover.Description>
          <div class="mt-1 flex flex-wrap items-center gap-x-1 gap-y-1 border-t border-[color-mix(in_srgb,var(--solus-container-border)_32%,transparent)] pt-2">
            <span class="mr-1 text-(--solus-text-tertiary)">Dismiss notice</span>
            <Button variant="ghost" size="xs" onclick={() => hide(entry, "untilClear")}>Until it clears</Button>
            <Button variant="ghost" size="xs" onclick={() => hide(entry, "hour")}>For 1 hour</Button>
            <Button variant="ghost" size="xs" onclick={() => hide(entry, "tomorrow")}>Until tomorrow</Button>
          </div>
        </Popover.Content>
      </Popover.Root>
    {/each}
  </div>
{/if}
