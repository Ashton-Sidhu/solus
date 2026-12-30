<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { Check as CheckIcon, Pin as PinIcon } from "@lucide/svelte";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import * as Command from "../ui/command";
  import { MenuSearch } from "../ui/menu";
  import HostRowContent from "./HostRowContent.svelte";
  import { matchingHostOptions, type HostOption } from "./lib/host-options";

  interface Props {
    label: string;
    options: readonly HostOption[];
    selected: readonly string[];
    onSelect: (id: string) => void;
    multiple?: boolean;
    canPin?: boolean;
    wide?: boolean;
    heading?: string;
    emptyLabel?: string;
    before?: Snippet;
    footer?: Snippet;
  }

  let {
    label,
    options,
    selected,
    onSelect,
    multiple = false,
    canPin = false,
    wide = false,
    heading,
    emptyLabel = "No hosts",
    before,
    footer,
  }: Props = $props();

  let query = $state("");
  let highlighted = $state(untrack(() => (multiple ? "" : (selected[0] ?? ""))));
  const visible = $derived(matchingHostOptions(options, query));
</script>

<Command.Root bind:value={highlighted} shouldFilter={false} {label} class="h-auto min-h-0">
  <MenuSearch bind:value={query} placeholder="Search hosts" />
  <Command.List class="max-h-[min(18rem,60dvh)] overflow-y-auto overscroll-contain p-1.5" aria-multiselectable={multiple ? "true" : undefined}>
    {#if !query}{@render before?.()}{/if}
    {#if visible.length > 0}
    <Command.Group {heading}>
      {#each visible as option, index (option.id)}
        {@const isSelected = selected.includes(option.id)}
        {@const pinned = canPin && !option.isSpecial && hostDisplay.has("pinned", option.id)}
        {#if index > 0 && !!visible[index - 1]?.isSpecial !== !!option.isSpecial}
          <div class="mx-1 my-1.5 h-px bg-(--solus-menu-hairline)"></div>
        {/if}
        <div class="group/host-row relative">
          <Command.Item
            value={option.id}
            disabled={option.disabled}
            data-menu-current={isSelected ? "" : undefined}
            aria-checked={multiple ? isSelected : undefined}
            class="pr-9 pointer-coarse:pr-12"
            onSelect={() => onSelect(option.id)}
          >
            <HostRowContent row={option.row} wrap={wide} />
            {#if option.count != null}<span class="shrink-0 tabular-nums text-muted-foreground">{option.count}</span>{/if}
          </Command.Item>
          {#if isSelected}
            <CheckIcon
              size={14}
              class="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-(--solus-accent) pointer-coarse:right-4 {canPin && !option.isSpecial ? 'group-hover/host-row:opacity-0 group-focus-within/host-row:opacity-0' : ''}"
              aria-hidden="true"
            />
          {/if}
          {#if canPin && !option.isSpecial}
            <button
              type="button"
              class="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-(--solus-text-tertiary) hover:text-(--solus-text-primary) group-hover/host-row:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-(--solus-accent) pointer-coarse:size-11 {pinned && !isSelected ? '' : isSelected ? 'opacity-0' : 'opacity-0 pointer-coarse:opacity-100'}"
              title={pinned ? "Unpin host" : "Pin host"}
              aria-label="{pinned ? 'Unpin' : 'Pin'} {option.row.label}"
              aria-pressed={pinned}
              onkeydown={(event) => {
                if (event.key === "Enter" || event.key === " ") event.stopPropagation();
              }}
              onclick={() => hostDisplay.toggle("pinned", option.id)}
            >
              <PinIcon size={14} class={pinned ? "fill-current text-primary" : ""} />
            </button>
          {/if}
        </div>
      {/each}
    </Command.Group>
    {:else if query || !before}
      <p class="m-0 px-2.5 py-3 text-center text-xs text-pretty text-(--solus-text-tertiary)">{query ? "No hosts match" : emptyLabel}</p>
    {/if}
    {@render footer?.()}
  </Command.List>
</Command.Root>
