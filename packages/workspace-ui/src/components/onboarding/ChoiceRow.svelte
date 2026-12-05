<script lang="ts">
  import type { Component, Snippet } from "svelte";

  interface Props {
    title: string;
    detail: string;
    icon?: Component<{ class?: string }>;
    isChosen: boolean;
    onchoose: () => void;
    trailing?: Snippet;
  }

  let { title, detail, icon: Icon, isChosen, onchoose, trailing }: Props = $props();
</script>

<div class="flex items-start gap-3.5 py-3">
  <button
    type="button"
    role="radio"
    aria-checked={isChosen}
    tabindex={isChosen ? 0 : -1}
    class="group/choice flex min-w-0 flex-1 items-start gap-3.5 overflow-hidden rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    onclick={onchoose}
  >
    <span
      class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] group-hover/choice:border-(--solus-text-secondary)"
      class:border-(--solus-text-primary)={isChosen}
      class:border-border={!isChosen}
      aria-hidden="true"
    >
      {#if isChosen}<span class="size-2 rounded-full bg-(--solus-text-primary)"></span>{/if}
    </span>
    {#if Icon}
      <span
        class="flex w-5 shrink-0 justify-center text-(--solus-text-primary) transition-opacity group-hover/choice:opacity-100"
        class:opacity-45={!isChosen}
        aria-hidden="true"><Icon class="mt-0.5 size-4" /></span
      >
    {/if}
    <span class="flex min-w-0 flex-1 flex-col gap-0.75">
      <span
        class="text-[14px] leading-5 group-hover/choice:text-(--solus-text-primary)"
        class:font-medium={isChosen}
        class:text-(--solus-text-primary)={isChosen}
        class:text-(--solus-text-secondary)={!isChosen}>{title}</span
      >
      <span class="text-[13px] leading-4.75 text-(--solus-text-tertiary) transition-opacity group-hover/choice:opacity-100" class:opacity-70={!isChosen}>{detail}</span>
    </span>
  </button>
  {#if trailing}<div class="flex w-30 shrink-0 justify-end">{@render trailing()}</div>{/if}
</div>
