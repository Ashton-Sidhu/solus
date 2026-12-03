<script lang="ts">
  /**
   * A device code that the person types on another page: the code large enough
   * to read across, and a Copy button that says "Copied" when the code is on
   * the clipboard. Each sign-in that shows such a code uses this one card.
   */
  import { onDestroy } from "svelte";
  import { Check as CheckIcon, Copy as CopyIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { copyText } from "../../lib/toasts";

  interface Props {
    code: string;
    /** One line above the code that says where to enter it. */
    hint?: string;
  }

  let { code, hint }: Props = $props();

  let isCopied = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(copiedTimer));

  async function copyCode() {
    if (!(await copyText(code))) return;
    isCopied = true;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (isCopied = false), 1500);
  }
</script>

<div class="flex w-full max-w-88 min-w-0 flex-col gap-1.5">
  {#if hint}<p class="m-0 text-[13px] leading-4.5 text-(--solus-text-secondary)">{hint}</p>{/if}
  <div class="flex h-11 min-w-0 items-center gap-2 rounded-lg border border-border pr-1.5 pl-3.5">
    <span class="min-w-0 flex-1 truncate font-mono text-[17px] font-medium tracking-[0.14em] text-(--solus-text-primary) select-all">{code}</span>
    <Button
      variant="ghost"
      size="sm"
      class="h-8 gap-1.5 rounded-md px-2.5 text-[13px] text-(--solus-text-secondary) hover:text-(--solus-text-primary) pointer-coarse:min-h-11"
      aria-label={isCopied ? "Copied" : "Copy the code"}
      onclick={() => void copyCode()}
    >
      {#if isCopied}<CheckIcon class="text-(--solus-status-complete)" />Copied{:else}<CopyIcon />Copy{/if}
    </Button>
  </div>
</div>
