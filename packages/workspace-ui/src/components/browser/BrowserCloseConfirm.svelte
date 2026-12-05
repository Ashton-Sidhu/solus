<script lang="ts">
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { Bot } from "@lucide/svelte";
  import type { BrowserAgentUse } from "@solus/contracts/browser-types";
  import { Button } from "../ui/button";
  import { agentUseSentence } from "./lib/agent-use";


  interface Props {
    pageLabel: string;
    use: BrowserAgentUse;
    onCancel: () => void;
    onConfirm: () => void;
  }

  let { pageLabel, use, onCancel, onConfirm }: Props = $props();

  useScope("modal-dialog", { exclusive: true, pre: true });
</script>

<div
  class="absolute inset-0 z-20 flex items-center justify-center bg-[color-mix(in_oklch,var(--solus-container-bg)_72%,transparent)] p-4"
  role="presentation"
  onkeydown={(event) => {
    if (event.key !== "Escape") return;
    // Spent here: the same press would otherwise close the pane too.
    event.stopPropagation();
    onCancel();
  }}
>
  <div
    class="text-workspace-chrome flex w-[min(22rem,100%)] flex-col gap-2.5 rounded-[14px] bg-[var(--popover)] p-3.5 shadow-[shadow:0_0_0_0.5px_var(--hairline-strongest),0_0.5rem_1rem_-0.5rem_rgba(0,0,0,0.18),0_2rem_3rem_-1.5rem_rgba(0,0,0,0.34)]"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="browser-close-confirm-title"
    aria-describedby="browser-close-confirm-body"
  >
    <div class="flex items-center gap-2">
      <span
        class="flex size-6 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklch,var(--warning)_16%,transparent)] text-[var(--warning)]"
      >
        <Bot class="size-3.5" aria-hidden="true" />
      </span>
      <span
        id="browser-close-confirm-title"
        class="min-w-0 truncate font-medium text-(--solus-text-primary)"
      >
        Close {pageLabel}?
      </span>
    </div>

    <p id="browser-close-confirm-body" class="text-(--solus-text-secondary)">
      {agentUseSentence(use)} Closing this page ends what it is doing.
    </p>

    <div class="flex items-center justify-end gap-1.5 pt-0.5">
      <!-- svelte-ignore a11y_autofocus -->
      <Button variant="ghost" size="sm" autofocus onclick={onCancel}>
        Keep it open
      </Button>
      <Button variant="destructive" size="sm" onclick={onConfirm}>
        Close anyway
      </Button>
    </div>
  </div>
</div>
