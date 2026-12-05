<script lang="ts">
  import { Highlighter as HighlighterIcon } from "@lucide/svelte";
  import * as TooltipUI from "../ui/tooltip";
  import { PAGE_PILL_ICON_BTN, PAGE_SOFT_ICON_BTN } from "../../lib/page-chrome";
  import { Button } from "../ui/button";

  interface Props {
    tokenHighlight: boolean;
    onToggle: () => void;
    shortcutHint?: string;
    inPill?: boolean;
  }

  let { tokenHighlight, onToggle, shortcutHint, inPill = false }: Props = $props();

  const hint = $derived(shortcutHint ? ` (${shortcutHint})` : "");
</script>

<TooltipUI.Root>
  <TooltipUI.Trigger>
    {#snippet child({ props: tooltipProps })}
      {#if inPill}
      <Button
        {...tooltipProps}
        variant="ghost"
        size="icon-sm"
        onclick={onToggle}
        aria-label={tokenHighlight ? "Disable token highlighting" : "Enable token highlighting"}
        aria-pressed={tokenHighlight}
        class={PAGE_PILL_ICON_BTN}
      >
        <HighlighterIcon strokeWidth={1.5} class="size-4" />
      </Button>
      {:else}
      <button
        {...tooltipProps}
        type="button"
        onclick={onToggle}
        aria-label={tokenHighlight ? "Disable token highlighting" : "Enable token highlighting"}
        aria-pressed={tokenHighlight}
        class="{PAGE_SOFT_ICON_BTN} {tokenHighlight ? 'bg-[var(--wash-3)]! text-foreground!' : ''}"
      >
        <HighlighterIcon size={15} strokeWidth={1.5} />
      </button>
      {/if}
    {/snippet}
  </TooltipUI.Trigger>
  <TooltipUI.Content value={tokenHighlight ? `Token highlighting on${hint}` : `Token highlighting off${hint}`} />
</TooltipUI.Root>
