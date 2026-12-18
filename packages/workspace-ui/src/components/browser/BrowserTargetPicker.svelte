<script lang="ts">
  import {
    ChevronLeft,
    ChevronRight,
    Eye,
    GitBranch,
    Globe,
    RefreshCw,
    RotateCw,
    Search,
  } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import type { BrowserDiscoveredTarget } from "@solus/contracts/browser-types";
  import { browserStore, type BrowserPageEntry } from "../../contexts/browser/browser.store.svelte";
  import * as TooltipUI from "../ui/tooltip";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import { addressProblem, navigableAddress } from "@solus/client-core/browser-address";
  import { addressParts } from "./lib/address";
  import {
    pageLabel,
    UNTRACKED_GROUP,
    type BrowserPageGroup,
  } from "./lib/page-tabs";


  import BrowserPageMenu from "./BrowserPageMenu.svelte";
  import BrowserStart from "./BrowserStart.svelte";
  import BrowserSuggestions from "./BrowserSuggestions.svelte";
  import type { LibraryLocation } from "../../contexts/browser/library.store.svelte";

  interface Props {
    location: LibraryLocation;
    visible: boolean;
    targets: BrowserDiscoveredTarget[];
    loading: boolean;
    onRefresh: () => void;
    onOpen: (target: BrowserDiscoveredTarget, temporary: boolean) => void;
    onOpenUrl: (url: string, temporary?: boolean) => void;
    onRefused: (problem: string) => void;
    openingUrl?: string | null;
    pageGroups: BrowserPageGroup[];
    onShowPage: (entry: BrowserPageEntry) => void;
    profile?: Snippet;
  }

  let {
    location,
    visible,
    targets,
    loading,
    onRefresh,
    onOpen,
    onOpenUrl,
    onRefused,
    openingUrl = null,
    pageGroups,
    onShowPage,
    profile,
  }: Props = $props();

  let addressDraft = $state("");
  let searchDraft = $state("");
  let temporary = $state(false);
  let addressAnchor = $state<HTMLDivElement>();
  let searchAnchor = $state<HTMLFormElement>();
  let anchor = $state<HTMLElement>();
  let suggestions = $state<BrowserSuggestions>();
  const query = $derived(anchor === addressAnchor ? addressDraft : searchDraft);

  function dismissSuggestions() {
    anchor = undefined;
  }

  function handleKey(event: KeyboardEvent) {
    if (!suggestions || event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      suggestions.move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Escape") {
      event.stopPropagation();
      dismissSuggestions();
    }
  }

  function submit(event: SubmitEvent, input: string) {
    event.preventDefault();
    if (openingUrl) return;
    const value = suggestions?.choice() ?? input;
    const problem = addressProblem(value);
    if (problem) {
      onRefused(problem);
      return;
    }
    const url = navigableAddress(value);
    if (!url) return;
    openAddress(url);
  }

  function openAddress(url: string) {
    dismissSuggestions();
    addressDraft = "";
    searchDraft = "";
    onOpenUrl(url, temporary);
  }
</script>

<div class="text-workspace-chrome flex min-h-0 flex-1 flex-col">
  <form
    class="@container/toolbar relative flex h-[2.625rem] w-full shrink-0 items-center gap-1.5 border-b border-[var(--hairline)] pr-2 pl-1.5"
    onsubmit={(event) => submit(event, addressDraft)}
  >
    <button
      type="button"
      class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) disabled:opacity-30"
      disabled
      aria-label="Back"
    >
      <ChevronLeft class="size-3.5" />
    </button>
    <button
      type="button"
      class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) disabled:opacity-30 @max-[26rem]/toolbar:hidden"
      disabled
      aria-label="Forward"
    >
      <ChevronRight class="size-3.5" />
    </button>
    <button
      type="button"
      class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) disabled:opacity-30"
      disabled
      aria-label="Reload"
    >
      <RotateCw class="size-3.5" />
    </button>
    <div
      bind:this={addressAnchor}
      class="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-[0.625rem] px-2.5 shadow-[0_0_0_.5px_color-mix(in_oklch,var(--foreground)_13%,transparent)] focus-within:shadow-[0_0_0_.5px_color-mix(in_oklch,var(--primary)_45%,transparent)]"
    >
      <Search class="size-3 shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
      <input
        class="text-workspace-chrome min-w-0 flex-1 bg-transparent text-(--solus-text-primary) outline-none placeholder:text-(--solus-text-tertiary)"
        placeholder="Search Google or enter a URL"
        disabled={openingUrl !== null}
        bind:value={addressDraft}
        onfocus={() => anchor = addressAnchor}
        oninput={() => anchor = addressAnchor}
        onblur={dismissSuggestions}
        onkeydown={handleKey}
        spellcheck="false"
        autocomplete="off"
        aria-label="Toolbar address"
      />
    </div>
    <span class="inline-flex min-w-0 shrink">
      {#if temporary}
        <span class="text-chrome-dense rounded-full bg-[var(--wash-2)] px-2 py-1">Private</span>
      {:else}
        {@render profile?.()}
      {/if}
    </span>
    <BrowserPageMenu {location} bind:temporary onOpen={(url) => onOpenUrl(url, temporary)} />
  </form>

  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto px-6">
    <div class="min-h-10 flex-[2]"></div>
    <div class="mx-auto flex w-full max-w-[34rem] flex-col gap-9">
      <div class="flex flex-col items-center gap-5">
        <span
          class="flex size-11 items-center justify-center rounded-2xl bg-[var(--wash-1)] text-(--solus-text-secondary) shadow-[shadow:0_0_0_0.5px_var(--hairline)]"
          aria-hidden="true"
        >
          <Globe class="size-5" strokeWidth={1.5} />
        </span>
        <form
          bind:this={searchAnchor}
          class="flex h-12 w-full items-center gap-3 rounded-full bg-[var(--card)] px-5 shadow-[shadow:0_0_0_0.5px_var(--hairline-strong),0_2px_8px_-2px_rgba(0,0,0,0.08)] transition-shadow focus-within:shadow-[shadow:0_0_0_1px_color-mix(in_oklch,var(--primary)_45%,transparent),0_4px_14px_-4px_rgba(0,0,0,0.12)]"
          onsubmit={(event) => submit(event, searchDraft)}
        >
          {#if openingUrl}
            <RotateCw
              class="size-4 shrink-0 animate-spin text-(--solus-text-tertiary) motion-reduce:animate-none"
              aria-hidden="true"
            />
          {:else}
            <Search class="size-4 shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
          {/if}
          <!-- svelte-ignore a11y_autofocus -->
          <input
            class="min-w-0 flex-1 bg-transparent text-[15px] text-(--solus-text-primary) outline-none placeholder:text-(--solus-text-tertiary)"
            placeholder={openingUrl ? `Opening ${openingUrl}…` : "Search Google or enter a URL"}
            disabled={openingUrl !== null}
            bind:value={searchDraft}
            onfocus={() => anchor = searchAnchor}
            oninput={() => anchor = searchAnchor}
            onblur={dismissSuggestions}
            onkeydown={handleKey}
            spellcheck="false"
            autocomplete="off"
            autofocus
            aria-label="Browser address"
          />
        </form>
      </div>

      {#if temporary}
        <p class="text-chrome-dense text-center text-(--solus-text-secondary)">Open an address without saved logins or history. Close all related tabs to discard site data.</p>
      {:else if visible && !openingUrl}
        {#key location}
          <BrowserStart {location} onOpen={onOpenUrl} />
        {/key}
        {#if anchor && query}
          {#key anchor}
            <BrowserSuggestions bind:this={suggestions} {location} {anchor} {query} onOpen={openAddress} onDismiss={dismissSuggestions} />
          {/key}
        {/if}
      {/if}

      {#if pageGroups.length}
        <section class="flex flex-col gap-1.5">
          <h2 class="text-chrome-dense px-2.5 font-medium text-(--solus-text-tertiary)">
            Open pages
          </h2>
          <ul class="flex flex-col">
            {#each pageGroups as group (group.key)}
              {#each group.entries as candidate (`${candidate.serverId}/${candidate.page.browserPageId}`)}
                {@const notice = browserStore.watchNotice(candidate)}
                <li>
                  <button
                    type="button"
                    class="flex h-9 w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-lg px-2.5 text-left transition-colors hover:bg-[var(--wash-2)] focus-visible:bg-[var(--wash-2)] focus-visible:outline-none disabled:hover:bg-transparent"
                    disabled={openingUrl !== null}
                    title={notice ?? candidate.page.url}
                    onclick={() => onShowPage(candidate)}
                  >
                    <Globe class="size-4 shrink-0 text-(--solus-text-tertiary)" strokeWidth={1.5} aria-hidden="true" />
                    <span class="min-w-0 flex-1 truncate text-(--solus-text-primary)">
                      {pageLabel(candidate.page, group.entries)}
                    </span>
                    {#if notice}
                      <span class="flex shrink-0 items-center gap-1 text-(--solus-text-tertiary)">
                        <Eye class="size-3 shrink-0" aria-hidden="true" />
                        Watch only
                      </span>
                    {/if}
                    {#if group.key !== UNTRACKED_GROUP}
                      <span class="flex max-w-[35%] shrink-0 items-center gap-1 text-(--solus-text-tertiary)">
                        <GitBranch class="size-3 shrink-0" aria-hidden="true" />
                        <MiddleTruncate value={group.label} class="min-w-0" />
                      </span>
                    {:else}
                      <span class="max-w-[35%] shrink-0 truncate text-(--solus-text-tertiary)">
                        {addressParts(candidate.page.url).host}
                      </span>
                    {/if}
                  </button>
                </li>
              {/each}
            {/each}
          </ul>
        </section>
      {/if}

      {#if targets.length}
        <section class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between px-2.5">
            <h2 class="text-chrome-dense font-medium text-(--solus-text-tertiary)">
              Running dev servers
            </h2>
            <TooltipUI.Root>
              <TooltipUI.Trigger>
                {#snippet child({ props })}
                  <button
                    {...props}
                    type="button"
                    class="-mr-1.5 flex size-6 items-center justify-center rounded-md text-(--solus-text-tertiary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary)"
                    aria-label="Scan again"
                    onclick={onRefresh}
                  >
                    <RefreshCw class="size-3.5 {loading ? 'animate-spin motion-reduce:animate-none' : ''}" />
                  </button>
                {/snippet}
              </TooltipUI.Trigger>
              <TooltipUI.Content side="bottom" value="Scan again" />
            </TooltipUI.Root>
          </div>

          <ul class="flex flex-col">
            {#each targets as target (target.url)}
              {@const opening = openingUrl === target.url}
              <li>
                <button
                  type="button"
                  class="flex h-9 w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-lg px-2.5 text-left transition-colors hover:bg-[var(--wash-2)] focus-visible:bg-[var(--wash-2)] focus-visible:outline-none disabled:hover:bg-transparent"
                  disabled={openingUrl !== null}
                  onclick={() => onOpen(target, temporary)}
                >
                  <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                    <span class="size-1.5 rounded-full bg-[var(--success)]"></span>
                  </span>
                  <span class="min-w-0 flex-1 truncate text-(--solus-text-primary)">
                    {target.title ?? target.url}
                  </span>
                  {#if opening}
                    <RotateCw
                      class="size-3 shrink-0 animate-spin text-(--solus-text-tertiary) motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <span class="shrink-0 text-(--solus-text-tertiary)">Opening…</span>
                  {:else}
                    {#if target.branch}
                      <span class="flex max-w-[35%] shrink-0 items-center gap-1 text-(--solus-text-tertiary)">
                        <GitBranch class="size-3 shrink-0" aria-hidden="true" />
                        <MiddleTruncate value={target.branch} class="min-w-0" />
                      </span>
                    {/if}
                    <span class="shrink-0 text-(--solus-text-tertiary) tabular-nums">
                      :{target.port}
                    </span>
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
    <div class="min-h-10 flex-[3]"></div>
  </div>
</div>
