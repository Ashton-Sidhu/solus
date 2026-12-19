<script module lang="ts">
  import type UnifiedPickerComponent from "./UnifiedPicker.svelte";
  import { afterPaint } from "../../../lib/after-paint";

  let UnifiedPicker = $state<typeof UnifiedPickerComponent | null>(null);
  let unifiedPickerFailed = $state(false);
  void afterPaint()
    .then(() => import("./UnifiedPicker.svelte"))
    .then(
      (module) => (UnifiedPicker = module.default),
      () => (unifiedPickerFailed = true),
    );
</script>

<script lang="ts">
  import { Search as MagnifyingGlassIcon } from "@lucide/svelte";
  import { getPopoverLayer } from "../../popoverLayer.svelte";
  import { portal } from "../../portal";
  import { modalSizeStyle, readSavedModalSize } from "../../ui/modal-resize";
  import { runtime } from "../../../contexts";
  import { Input } from "../../ui/input";
  import { Skeleton } from "../../ui/skeleton";
  import PickerListSkeleton from "./PickerListSkeleton.svelte";
  import PickerPreviewSkeleton from "./PickerPreviewSkeleton.svelte";

  interface Props {
    onClose: () => void;
  }
  let { onClose }: Props = $props();

  let query = $state("");
  const layer = getPopoverLayer();
  const savedSizeStyle = modalSizeStyle(readSavedModalSize("session-picker"));
  const TAB_WIDTHS = ["2rem", "4rem", "3rem", "3.25rem", "6rem", "5.5rem", "4rem"];
</script>

{#if UnifiedPicker}
  <UnifiedPicker open {onClose} initialQuery={query} />
{:else if layer.el}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    use:portal={layer.el}
    class="pointer-events-auto fixed inset-0 z-[200] flex items-center justify-center overflow-hidden modal-backdrop"
    role="presentation"
    onmousedown={(event) => event.target === event.currentTarget && onClose()}
  >
    <div
      style={savedSizeStyle}
      class="flex h-[70%] w-[76%] max-w-full flex-col overflow-hidden rounded-3xl bg-popover text-menu text-popover-foreground shadow-[var(--solus-popover-shadow),0_0_0_0.5px_var(--hairline-strong),inset_0_0.0625rem_0_rgba(255,255,255,0.14)] outline-none"
      role="dialog"
      aria-label="Search"
      aria-busy={!unifiedPickerFailed}
      tabindex="-1"
      data-testid="picker-shell-skeleton"
      {@attach (el) => { if (runtime.shouldSuppressFocus) el.focus(); }}
      onkeydown={(event) => event.key === "Escape" && onClose()}
    >
      <div class="flex h-[3.3125rem] shrink-0 items-center gap-3 px-5">
        <MagnifyingGlassIcon size={14} class="shrink-0 text-(--solus-text-tertiary) opacity-65" />
        <Input bare type="text" bind:value={query} aria-label="Search" placeholder="Search" autofocus={!runtime.shouldSuppressFocus} />
      </div>
      {#if unifiedPickerFailed}
        <p class="px-5" role="alert">Could not load the search.</p>
      {:else}
        <div class="flex shrink-0 items-center gap-3 border-b border-(--solus-menu-hairline) px-6 pb-4" aria-hidden="true">
          {#each TAB_WIDTHS as width, i (i)}
            <Skeleton class="h-2.5 rounded-[0.25rem]" style="width:{width}" />
          {/each}
        </div>
        <div class="flex min-h-0 flex-1 overflow-hidden">
          <div class="w-1/2 shrink-0 overflow-hidden border-r border-(--solus-menu-hairline) px-2 pt-2">
            <PickerListSkeleton label="Loading search" />
          </div>
          <div class="min-w-0 flex-1">
            <PickerPreviewSkeleton />
          </div>
        </div>
      {/if}
    </div>
  </div>
{/if}
