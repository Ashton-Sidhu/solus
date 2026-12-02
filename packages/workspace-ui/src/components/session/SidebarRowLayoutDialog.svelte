<script lang="ts">
  /**
   * Settings → Appearance → Session rows → Customize: the row layout editor
   * in a dialog of two floating cards on a soft surface, a copy of the
   * sidebar beside the lanes. Every change saves at once; Done only closes.
   * Reset returns to the default row, hover actions, and tooltip.
   */
  import { Dialog } from "bits-ui";
  import { RotateCcw as ResetIcon, X } from "@lucide/svelte";
  import { getSettingsContext } from "../../contexts";
  import { Button } from "../ui/button";
  import SidebarRowLayoutEditor from "./SidebarRowLayoutEditor.svelte";
  import { isSidebarRowCustomized } from "./lib/sidebar-row-hover";

  let { isOpen = $bindable() }: { isOpen: boolean } = $props();

  const settings = getSettingsContext();
  const isChanged = $derived(isSidebarRowCustomized(settings));

  function reset() {
    settings.setPersonal("sidebarRowLayout", {});
    settings.setPersonal("sidebarRowActions", {});
    settings.setPersonal("sidebarTooltipItems", {});
  }
</script>

<Dialog.Root bind:open={isOpen}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none" />
    <!-- Centred with margins, not a translate, so the zoom of the animation does not fight the position.
         A portalled overlay sizes against the window: a share of it, up to a cap, so a laptop gets a
         dialog in proportion to the app and a large display does not get a sprawling one. -->
    <Dialog.Content
      class="@container text-workspace-chrome fixed inset-0 z-[10001] m-auto flex h-[min(64rem,90dvh)] w-[min(96rem,94vw)] flex-col rounded-[1.75rem] bg-[color-mix(in_oklch,var(--foreground)_4%,var(--solus-popover-bg))] p-4 shadow-[0_0_0_1px_color-mix(in_oklch,var(--foreground)_7%,transparent),0_30px_80px_color-mix(in_oklch,var(--foreground)_20%,transparent)] duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none"
    >
      <SidebarRowLayoutEditor>
        {#snippet header()}
          <div class="flex items-start justify-between gap-4">
            <div class="flex min-w-0 flex-col gap-1.5">
              <Dialog.Title class="text-xl leading-[1.625rem] font-semibold tracking-[-0.01em] text-foreground">Session rows</Dialog.Title>
              <Dialog.Description class="text-pretty text-(--solus-text-secondary)">Choose what each session row in the sidebar shows, and where, with its hover actions and tooltip.</Dialog.Description>
            </div>
            <Dialog.Close>
              {#snippet child({ props })}
                <Button {...props} variant="ghost" size="icon-sm" class="-mt-1 -mr-1 shrink-0 text-(--solus-text-tertiary) pointer-coarse:tap-area" aria-label="Close"><X size={16} /></Button>
              {/snippet}
            </Dialog.Close>
          </div>
        {/snippet}
        {#snippet footer()}
          <div class="flex shrink-0 items-center justify-between gap-3 border-t border-border px-6 py-3.5">
            <Button variant="ghost" size="sm" class="-ml-3 gap-1.5 text-(--solus-text-secondary) pointer-coarse:min-h-11" disabled={!isChanged} onclick={reset}>
              <ResetIcon size={14} aria-hidden="true" />
              Reset to default
            </Button>
            <div class="flex items-center gap-3.5">
              <span class="text-[13px] leading-[1.125rem] text-(--solus-text-tertiary) @max-[40rem]:hidden">Changes save as you make them</span>
              <Dialog.Close>
                {#snippet child({ props })}
                  <Button {...props} class="h-[2.125rem] px-[1.125rem] font-semibold pointer-coarse:min-h-11">Done</Button>
                {/snippet}
              </Dialog.Close>
            </div>
          </div>
        {/snippet}
      </SidebarRowLayoutEditor>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
