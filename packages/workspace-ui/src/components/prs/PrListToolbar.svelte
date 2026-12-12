<script lang="ts">
  import { onDestroy, type Snippet } from "svelte";
  import { prSearchUrl } from "@solus/client-core/pr-host-query";
  import { toasts } from "../../lib/toasts";
  import {
    ArrowUpDown as ArrowUpDownIcon,
    ListFilter as ListFilterIcon,
    LoaderCircle,
    Search as SearchIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import type { PrSortMode } from "./lib/pr-utils";
  import type { PrFilterGroup } from "./lib/pr-filter-menu";
  import PrFilterSubmenu from "./PrFilterSubmenu.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";

  interface Props {
    query: string;
    onOpenUrl: (address: string, current: () => boolean) => Promise<void>;
    searchEl?: HTMLInputElement | null;
    placeholder?: string;
    sortMode: PrSortMode;
    sortOptions: { value: PrSortMode; label: string }[];
    filterGroups: PrFilterGroup[];
    projectFilter?: Snippet;
    savedViews?: Snippet;
    projectFilterActive?: boolean;
    onClearFilters?: () => void;
    onSearchFocusChange?: (focused: boolean) => void;
  }

  let {
    query = $bindable(),
    onOpenUrl,
    searchEl = $bindable(null),
    placeholder = "Search pull requests or paste a PR URL",
    sortMode = $bindable(),
    sortOptions,
    filterGroups,
    projectFilter,
    savedViews,
    projectFilterActive = false,
    onClearFilters,
    onSearchFocusChange,
  }: Props = $props();

  let pending = $state(false);
  let request = 0;
  onDestroy(() => { request++; });

  async function openUrl(address: string) {
    if (pending) return;
    const id = ++request;
    const current = () => request === id && query === address;
    pending = true;
    try {
      await onOpenUrl(address, current);
      if (current()) query = "";
    } catch (error) {
      if (current()) toasts.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (id === request) pending = false;
    }
  }

  let sortOpen = $state(false);
  let filtersOpen = $state(false);
  const activeFilterCount = $derived(
    filterGroups.reduce((count, group) => count + (group.multiple ? (group.selected?.length ?? 0) : Number(group.active)), 0) + Number(projectFilterActive),
  );
</script>

<div
  class="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-workspace-chrome @max-[32rem]/listpage:basis-full @max-[30rem]/pane:order-3 @max-[30rem]/pane:basis-full"
>
  <div
    class="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-card px-2.5 @max-[32rem]/listpage:basis-full shadow-[shadow:var(--elev-ring)] focus-within:shadow-[0_0_0_1px_color-mix(in_oklch,var(--primary)_45%,transparent)] @max-[30rem]/pane:h-10 @max-[30rem]/pane:text-base"
  >
    {#if pending}
      <LoaderCircle size={16} class="shrink-0 text-muted-foreground motion-safe:animate-spin" aria-hidden="true" />
    {:else}
      <SearchIcon size={16} class="shrink-0 text-muted-foreground" aria-hidden="true" />
    {/if}
    <input
      bind:this={searchEl}
      bind:value={query}
      type="text"
      name="pull-request-search"
      {placeholder}
      class="w-full min-w-0 border-0 bg-transparent caret-[var(--primary)] outline-none placeholder:text-muted-foreground"
      aria-label={placeholder}
      aria-busy={pending}
      oninput={(event) => {
        request++;
        pending = false;
        const value = event.currentTarget.value;
        if (event instanceof InputEvent && event.inputType === "insertFromPaste" && prSearchUrl(value)) {
          query = value;
          void openUrl(value);
        }
      }}
      onkeydown={(event) => {
        if (event.key !== "Enter" || event.isComposing || !prSearchUrl(query)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void openUrl(query);
      }}
      onfocus={() => onSearchFocusChange?.(true)}
      onblur={() => onSearchFocusChange?.(false)}
    />
  </div>

  <DropdownMenu.Root bind:open={sortOpen}>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="relative flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-card px-2 text-foreground shadow-[shadow:var(--elev-ring)] hover:bg-[var(--wash-1)] @min-[40rem]/listpage:pr-3 @max-[32rem]/listpage:pr-3 @max-[30rem]/pane:h-10"
          aria-label="Sort pull requests"
          title="Sort"
        >
          <ArrowUpDownIcon size={16} class="shrink-0 text-muted-foreground" />
          <span class="@max-[40rem]/listpage:@min-[32rem]/listpage:hidden">Sort</span>
          <span
            class="pointer-events-none absolute top-1/2 left-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
            aria-hidden="true"
          ></span>
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[170px]">
      <DropdownMenu.RadioGroup bind:value={sortMode}>
        {#each sortOptions as option (option.value)}
          <DropdownMenu.RadioItem value={option.value}>
            {option.label}
          </DropdownMenu.RadioItem>
        {/each}
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  </DropdownMenu.Root>

  <DropdownMenu.Root bind:open={filtersOpen}>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="relative flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 shadow-[shadow:var(--elev-ring)] hover:bg-[var(--wash-1)] @min-[40rem]/listpage:pr-3 @max-[32rem]/listpage:pr-3 @max-[30rem]/pane:h-10 bg-card text-foreground data-[state=open]:bg-[var(--wash-1)]"
          aria-label={activeFilterCount > 0
            ? `Filter pull requests (${activeFilterCount} active)`
            : "Filter pull requests"}
          title="Filters"
        >
          <ListFilterIcon size={16} class="shrink-0 text-muted-foreground" />
          <span class="@max-[40rem]/listpage:@min-[32rem]/listpage:hidden">Filters</span>
          {#if activeFilterCount > 0}
            <span class="text-xs text-muted-foreground tabular-nums">{activeFilterCount}</span>
          {/if}
          <span
            class="pointer-events-none absolute top-1/2 left-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
            aria-hidden="true"
          ></span>
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content
      side="bottom"
      align="end"
      alignOffset={400}
      sideOffset={6}
      class="w-64"
    >
      {#each filterGroups as group, index (group.key)}
        {@const Icon = group.icon}
        {#if index === 2}<DropdownMenu.Separator />{/if}
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger>
            <Icon size={14} class="shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1 truncate">{group.label}</span>
            <span class="max-w-24 truncate text-muted-foreground">{group.valueLabel}</span>
          </DropdownMenu.SubTrigger>
          <PrFilterSubmenu {group} />
        </DropdownMenu.Sub>
      {/each}
      {#if projectFilter}
        <DropdownMenu.Separator />
        {@render projectFilter()}
      {/if}
      {#if savedViews}
        <DropdownMenu.Separator />
        {@render savedViews()}
      {/if}
      {#if onClearFilters && activeFilterCount > 0}
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={onClearFilters}>
          <XIcon size={14} class="shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate">Clear filters</span>
        </DropdownMenu.Item>
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Root>

</div>
