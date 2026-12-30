<script lang="ts">
  import { X as XIcon } from "@lucide/svelte";
  import type { ApplyPlace } from "@solus/client-core/apply-settings";
  import { applyBarText, type ApplyBar } from "@solus/client-core/apply-settings-session";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import { applySettingsStore } from "./apply-settings.store.svelte";
  import { hostPlace } from "./lib/setting-places";

  let { bar, onApply, onUndone }: { bar: ApplyBar; onApply: () => void; onUndone?: (place: ApplyPlace) => void } = $props();

  const isUndoing = $derived(applySettingsStore.isUndoing);

  async function undo() {
    const place = bar.place;
    try {
      await applySettingsStore.undo(place);
    } catch (error) {
      toasts.error("Could not undo every change", { description: error instanceof Error ? error.message : String(error) });
    }
    onUndone?.(place);
  }
</script>

<div class="pointer-events-none absolute inset-x-0 bottom-6 z-10 flex justify-center px-4 @max-[30rem]/pane:bottom-0 @max-[30rem]/pane:px-2 @max-[30rem]/pane:pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]">
  <div
    role="toolbar"
    aria-label="Changed settings"
    data-testid="apply-settings-bar"
    class="pointer-events-auto flex min-w-0 max-w-full items-center gap-1 rounded-full border border-(--solus-popover-border) bg-(--solus-popover-bg) py-1.5 pr-1.5 pl-4 text-workspace-chrome shadow-(--solus-popover-shadow) animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none @max-[30rem]/pane:w-full @max-[30rem]/pane:flex-wrap @max-[30rem]/pane:rounded-2xl @max-[30rem]/pane:p-2.5"
  >
    <span role="status" title={bar.kind === "changed" ? bar.changes.map(({ setting }) => setting.label).join("\n") : undefined} class="mr-2 min-w-0 truncate text-foreground tabular-nums @max-[30rem]/pane:mr-0 @max-[30rem]/pane:basis-[calc(100%-3rem)] @max-[30rem]/pane:px-1.5">
      {applyBarText(bar, hostPlace(bar.place.hostId))}
    </span>
    <span class="contents @max-[30rem]/pane:order-last @max-[30rem]/pane:flex @max-[30rem]/pane:w-full @max-[30rem]/pane:justify-end @max-[30rem]/pane:gap-1.5">
      {#if bar.kind === "applied"}
        <Button variant="ghost" size="sm" class="rounded-full pointer-coarse:min-h-11" onclick={onApply}>{bar.place.path ? "See checkouts" : "See hosts"}</Button>
      {/if}
      {#if bar.kind === "changed" || bar.written.length > 0}
        <Button variant="ghost" size="sm" class="rounded-full pointer-coarse:min-h-11" disabled={isUndoing} onclick={() => void undo()}>{isUndoing ? "Undoing…" : "Undo"}</Button>
      {/if}
      {#if bar.kind === "changed"}
        <Button size="sm" class="rounded-full px-3.5 pointer-coarse:min-h-11" disabled={isUndoing} onclick={onApply}>{bar.place.path ? "Apply to other checkouts" : "Apply to other hosts"}</Button>
      {/if}
    </span>
    <Button variant="ghost" size="icon-sm" class="rounded-full text-muted-foreground pointer-coarse:tap-area @max-[30rem]/pane:ml-auto" aria-label="Dismiss" onclick={() => applySettingsStore.dismiss(bar.place)}>
      <XIcon size={14} />
    </Button>
  </div>
</div>
