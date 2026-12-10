<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    isBrowsing: boolean;
    isReaderOpen: boolean;
    isFilled: boolean;
    isRailFilled: boolean;
    rail: Snippet;
    reader: Snippet;
    bar?: Snippet;
    onfollow: (skillId: string) => void;
  }

  let { isBrowsing, isReaderOpen, isFilled, isRailFilled, rail, reader, bar, onfollow }: Props = $props();

  let railEl = $state<HTMLElement | null>(null);
  let readerEl = $state<HTMLElement | null>(null);

  export function isRailVisible(): boolean {
    return railEl?.checkVisibility() ?? false;
  }

  export function focusSkill(skillId: string) {
    const button = rowButtons().find((button) => button.dataset.skillOpen === skillId);
    button?.focus();
    button?.closest("li")?.scrollIntoView({ block: "nearest" });
  }

  export function showOpenSkill(skillId: string) {
    rowButtons().find((button) => button.dataset.skillOpen === skillId)?.closest("li")?.scrollIntoView({ block: "nearest" });
    if (document.activeElement === document.body || !document.activeElement?.checkVisibility()) readerEl?.focus();
  }

  function rowButtons(): HTMLButtonElement[] {
    return [...(railEl?.querySelectorAll<HTMLButtonElement>("button[data-skill-open]") ?? [])];
  }

  function moveBetweenRows(event: KeyboardEvent) {
    if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || event.metaKey || event.ctrlKey || event.altKey) return;
    const buttons = rowButtons();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const current = buttons.findIndex((button) => button === document.activeElement);
    const next = current + step;
    if (current === -1 && step === -1) return;
    event.preventDefault();
    if (next < 0) return railEl?.querySelector("input")?.focus();
    const button = buttons[next];
    if (!button?.dataset.skillOpen) return;
    button.focus();
    if (!isBrowsing && readerEl?.checkVisibility()) onfollow(button.dataset.skillOpen);
  }
</script>

<div class={["relative flex flex-col text-foreground", isFilled && "min-h-0 flex-1"]}>
  <div class={["flex flex-col", isReaderOpen ? "min-h-0 flex-1 @max-[44rem]/skill-page:hidden" : isRailFilled ? "min-h-0 flex-1" : "shrink-0", !isBrowsing && "@min-[44rem]/skill-page:contents"]}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class={[
        "@container/skills flex min-h-0 flex-1 flex-col",
        !isBrowsing && "@min-[44rem]/skill-page:absolute @min-[44rem]/skill-page:top-1 @min-[44rem]/skill-page:left-5 @min-[44rem]/skill-page:z-3 @min-[44rem]/skill-page:max-h-[calc(100%-1.5rem)] @min-[44rem]/skill-page:w-70 @min-[44rem]/skill-page:overflow-hidden @min-[44rem]/skill-page:rounded-xl @min-[44rem]/skill-page:border @min-[44rem]/skill-page:border-(--hairline) @min-[44rem]/skill-page:bg-[color-mix(in_oklch,var(--foreground)_1.5%,var(--background))] @min-[44rem]/skill-page:shadow-[0_8px_24px_-16px_rgb(0_0_0/0.12)] dark:@min-[44rem]/skill-page:shadow-none",
      ]}
      bind:this={railEl}
      onkeydown={moveBetweenRows}
    >
      {@render rail()}
    </div>
  </div>

  {#if !isBrowsing}
    <div bind:this={readerEl} tabindex="-1" class={["min-h-0 flex-1 outline-none @min-[44rem]/skill-page:relative @min-[44rem]/skill-page:pl-76", !isReaderOpen && isRailFilled && "@max-[44rem]/skill-page:hidden"]}>
      {@render reader()}
    </div>
  {/if}

  {#if bar}
    <div class={["pointer-events-none absolute inset-x-0 bottom-0 z-2 flex h-24 items-end justify-center bg-linear-to-t from-background to-transparent pb-4.5", !isBrowsing && "@min-[44rem]/skill-page:pl-76"]}>
      {@render bar()}
    </div>
  {/if}
</div>
