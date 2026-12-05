<script lang="ts">
  import { Search as MagnifyingGlassIcon, X as XIcon } from "@lucide/svelte";
  import type { WorkspaceFilter } from "./lib/workspace-items";
  import { clearChip, filterChips, parseToken } from "./lib/workspace-items";
  import { runtime } from "../../contexts";
  import {
    FILTER_SEARCH_INPUT,
  } from "../ui/list-page/filter-styles";

  interface Props {
    filter: WorkspaceFilter;
    totalCount: number;
    itemNoun?: string;
    scopeLabel: string;
    matches: number | null;
    ref?: HTMLInputElement | null;
  }

  let { filter, totalCount, itemNoun = "artifacts", scopeLabel, matches, ref = $bindable(null) }: Props = $props();

  const chips = $derived(filterChips(filter));

  function absorbTokens(value: string): string {
    let rest = "";
    const words = value.split(/(\s+)/)
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const isLast = i >= words.length - 1;
      const patch = !isLast && word.trim() ? parseToken(word.trim()) : null;
      if (patch) Object.assign(filter, patch);
      else rest += word;
    }
    return rest.replace(/\s{2,}/g, " ");
  }

  function handleInput(e: Event) {
    if (!(e.target instanceof HTMLInputElement)) return;
    const input = e.target;
    const absorbed = absorbTokens(input.value);
    if (absorbed !== input.value) input.value = absorbed;
    filter.text = absorbed;
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!(e.target instanceof HTMLInputElement)) return;
    const input = e.target;
    if (e.key === "Backspace" && input.selectionStart === 0 && input.selectionEnd === 0 && chips.length > 0) {
      e.preventDefault();
      clearChip(filter, chips[chips.length - 1].key);
      return;
    }
    if (e.key === "Enter" && runtime.isTouchDevice && !runtime.hasKeyboardPointer) {
      e.stopPropagation();
      e.preventDefault();
      input.blur();
    }
  }
</script>

<div class="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-card px-2.5 text-workspace-chrome shadow-[0_0_0_.5px_var(--hairline-strong),0_1px_2px_color-mix(in_oklch,var(--foreground)_4%,transparent)] transition-shadow duration-150 hover:shadow-[0_0_0_.5px_color-mix(in_oklch,var(--foreground)_20%,transparent),0_1px_2px_color-mix(in_oklch,var(--foreground)_4%,transparent)] focus-within:shadow-[0_0_0_1px_color-mix(in_oklch,var(--primary)_45%,transparent),0_0_0_4px_color-mix(in_oklch,var(--primary)_10%,transparent)]! @max-[30rem]/pane:h-10 @max-[30rem]/pane:text-base">
  <MagnifyingGlassIcon size={16} class="shrink-0 text-muted-foreground" />

  {#each chips as chip (chip.key)}
    <button
      type="button"
      class="flex h-[19px] shrink-0 cursor-pointer items-center gap-1 rounded-md border-0 bg-[color-mix(in_oklch,var(--primary)_13%,transparent)] pr-[5px] pl-[7px] font-medium text-[color-mix(in_oklch,var(--primary)_82%,var(--foreground))] transition-colors duration-150 hover:bg-[color-mix(in_oklch,var(--primary)_20%,transparent)] @max-[30rem]/pane:h-6 @max-[30rem]/pane:text-xs"
      onclick={() => clearChip(filter, chip.key)}
      aria-label={`Remove filter ${chip.token}`}
      title="Remove filter"
    >
      {chip.token}
      <XIcon size={9} weight="bold" />
    </button>
  {/each}

  <input
    bind:this={ref}
    value={filter.text}
    type="text"
    class="{FILTER_SEARCH_INPUT} min-w-16"
    placeholder={chips.length > 0
      ? "Filter…"
      : `Search ${totalCount > 0 ? `${totalCount} ` : ""}${itemNoun} in ${scopeLabel}…`}
    aria-label="Search {itemNoun}"
    oninput={handleInput}
    onkeydown={handleKeydown}
  />

  {#if matches !== null}
    <span class="shrink-0 tabular-nums text-muted-foreground opacity-75">
      {matches} {matches === 1 ? "match" : "matches"}
    </span>
  {/if}
</div>
