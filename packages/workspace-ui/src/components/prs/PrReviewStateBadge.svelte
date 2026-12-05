<script lang="ts">
  import {
    CircleCheck as CheckCircleIcon,
    RefreshCcw as ArrowsCounterClockwiseIcon,
    MessageCircle as ChatCircleIcon,
    CircleMinus as MinusCircleIcon,
  } from "@lucide/svelte";
  import type { PrReviewer } from "@solus/contracts/providers";

  let { state }: { state: PrReviewer["state"] } = $props();

  const tone = $derived(
    state === "APPROVED"
      ? "text-(--solus-art-positive) bg-[color:color-mix(in_srgb,var(--solus-art-positive)_12%,transparent)]"
      : state === "CHANGES_REQUESTED"
        ? "text-(--solus-art-negative) bg-[color:color-mix(in_srgb,var(--solus-art-negative)_12%,transparent)]"
        : "text-muted-foreground bg-muted",
  );
</script>

<span
  class="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-normal whitespace-nowrap {tone}"
>
  {#if state === "APPROVED"}
    <CheckCircleIcon size={10} weight="fill" />
    Approved
  {:else if state === "CHANGES_REQUESTED"}
    <ArrowsCounterClockwiseIcon size={10} weight="bold" />
    Changes
  {:else if state === "COMMENTED"}
    <ChatCircleIcon size={10} weight="fill" />
    Commented
  {:else if state === "DISMISSED"}
    <MinusCircleIcon size={10} weight="fill" />
    Dismissed
  {:else}
    Pending
  {/if}
</span>
