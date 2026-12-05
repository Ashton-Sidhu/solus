<script lang="ts">
  import { Check as CheckIcon, Copy as CopyIcon } from "@lucide/svelte";
  import { Button } from "../../ui/button";
  import type { CopiedValueKind } from "../lib/outside-apps-share";
  import { outsideApps } from "./outside-apps.svelte";

  interface Props {
    label: string;
    value: string;
    kind: CopiedValueKind;
    onCopied?: () => void;
  }

  let { label, value, kind, onCopied }: Props = $props();

  let isCopied = $state(false);
  let resetTimer: ReturnType<typeof setTimeout> | null = null;

  async function copy() {
    if (!(await outsideApps.copy(kind, value))) return;
    isCopied = true;
    onCopied?.();
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => (isCopied = false), 1500);
  }

  $effect(() => () => {
    if (resetTimer) clearTimeout(resetTimer);
  });
</script>

<div class="flex min-w-0 items-center gap-2 rounded-lg bg-muted py-1.5 pr-1.5 pl-3">
  <span class="shrink-0 text-chrome-dense text-(--solus-text-secondary)">{label}</span>
  <span class="min-w-0 flex-1 truncate text-chrome-dense text-(--solus-text-primary) select-text">{value}</span>
  <Button
    variant="ghost"
    size="icon-xs"
    class="shrink-0 text-muted-foreground pointer-coarse:tap-area"
    onclick={() => void copy()}
    aria-label={`Copy ${label.toLowerCase()}`}
  >
    {#if isCopied}
      <CheckIcon size={14} class="text-(--solus-status-complete)" />
    {:else}
      <CopyIcon size={14} />
    {/if}
  </Button>
</div>
