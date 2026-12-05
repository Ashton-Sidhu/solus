<script lang="ts">
  import type { Snippet } from "svelte";
  import { X as XIcon, Maximize as ArrowsOutIcon, Minimize as ArrowsInIcon } from "@lucide/svelte";
  import { PAGE_ICON_BTN, PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN, PAGE_RAISED_ICON_BTN, PAGE_SOFT_ICON_BTN } from "../../lib/page-chrome";
  import { Button } from "./button";
  import { comboHint, type BindingId } from "../../lib/keybindings/manifest";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { underStrip } from "./lib/pane-strip";

  interface Props {
    onClose: () => void;
    onToggleMaximize?: (() => void) | null;
    maximized?: boolean;
    maximizeBinding?: BindingId;
    trailing?: Snippet;
    closeLabel?: string;
    closeTestId?: string;
    raised?: "strong" | "soft" | "pill";
  }

  let {
    onClose,
    onToggleMaximize,
    maximized = false,
    maximizeBinding = "pane.maximize",
    trailing,
    closeLabel = "Close pane",
    closeTestId,
    raised,
  }: Props = $props();

  const buttonClass = $derived(
    raised === "strong"
      ? PAGE_RAISED_ICON_BTN
      : raised === "soft"
        ? PAGE_SOFT_ICON_BTN
        : PAGE_ICON_BTN,
  );
  const iconStroke = $derived(raised ? 1.5 : 2);
  const isUnderStrip = underStrip();

  const maximizeHint = $derived(comboHint(maximizeBinding));
  const maximizeTooltip = $derived(
    `${maximized ? "Restore panel" : "Maximize"}${maximizeHint ? ` (${maximizeHint})` : ""}`,
  );
</script>

{#if !isUnderStrip()}
<div
  class="no-drag pointer-events-auto absolute right-2.5 top-0 z-30 flex h-(--solus-chrome-row-h,2.5rem) items-center {raised ? 'gap-1.5' : 'gap-1'}"
>
  {#if trailing}{@render trailing()}{/if}

  {#if raised === "pill"}
    <div class={PAGE_PILL_GROUP} role="group" aria-label="Pane controls">
      {#if onToggleMaximize}
        <TooltipUI.Root>
          <TooltipUI.Trigger>
            {#snippet child({ props })}
              <Button
                {...props}
                variant="ghost"
                size="icon-sm"
                class="{PAGE_PILL_ICON_BTN} cursor-pointer"
                onclick={onToggleMaximize}
                aria-label={maximized ? "Restore panel size" : "Maximize panel"}
              >
                {#if maximized}
                  <ArrowsInIcon class="size-4" strokeWidth={1.5} />
                {:else}
                  <ArrowsOutIcon class="size-4" strokeWidth={1.5} />
                {/if}
              </Button>
            {/snippet}
          </TooltipUI.Trigger>
          <TooltipUI.Content value={maximizeTooltip} />
        </TooltipUI.Root>
      {/if}
      <Button
        variant="ghost"
        size="icon-sm"
        class="{PAGE_PILL_ICON_BTN} cursor-pointer"
        onclick={onClose}
        aria-label={closeLabel}
        data-testid={closeTestId}
      >
        <XIcon class="size-4" strokeWidth={1.5} />
      </Button>
    </div>
  {:else}
  {#if onToggleMaximize}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class={buttonClass}
            onclick={onToggleMaximize}
            aria-label={maximized ? "Restore panel size" : "Maximize panel"}
          >
            {#if maximized}
              <ArrowsInIcon size={15} strokeWidth={iconStroke} />
            {:else}
              <ArrowsOutIcon size={15} strokeWidth={iconStroke} />
            {/if}
          </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={maximizeTooltip} />
    </TooltipUI.Root>
  {/if}

  <button
    type="button"
    class={buttonClass}
    onclick={onClose}
    aria-label={closeLabel}
    data-testid={closeTestId}
  >
    <XIcon size={16} strokeWidth={iconStroke} />
  </button>
  {/if}
</div>
{/if}
