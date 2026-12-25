<script lang="ts">
  import { Highlighter as HighlighterIcon } from "@lucide/svelte";
  import * as TooltipUI from "../ui/tooltip";
  import { PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import { Button } from "../ui/button";

  interface Props {
    tokenHighlight: boolean;
    onToggle: () => void;
    shortcutHint: string;
  }

  let { tokenHighlight, onToggle, shortcutHint }: Props = $props();
</script>

<TooltipUI.Root>
  <TooltipUI.Trigger>
    {#snippet child({ props: tooltipProps })}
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
    {/snippet}
  </TooltipUI.Trigger>
  <TooltipUI.Content value={tokenHighlight ? `Token highlighting on (${shortcutHint})` : `Token highlighting off (${shortcutHint})`} />
</TooltipUI.Root>
