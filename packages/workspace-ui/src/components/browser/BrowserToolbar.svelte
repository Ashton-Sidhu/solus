<script lang="ts">
  import {
    ChevronLeft,
    ChevronRight,
    Eraser,
    ExternalLink,
    Highlighter,
    Lock,
    LockOpen,
    RotateCw,
    Moon,
    Sun,
    SunMoon,
    SquareTerminal,
  } from "@lucide/svelte";
  import { tick, type Snippet } from "svelte";
  import type {
    BrowserAppearance,
    BrowserPage,
    BrowserViewport,
    BrowserViewportRequest,
  } from "@solus/contracts/browser-types";
  import { loginOrigin } from "@solus/contracts/browser-passwords";
  import { addressProblem, navigableAddress } from "@solus/client-core/browser-address";
  import { addressParts } from "./lib/address";
  import * as TooltipUI from "../ui/tooltip";
  import BrowserPageMenu from "./BrowserPageMenu.svelte";
  import BrowserViewportChip from "./BrowserViewportChip.svelte";


  import type BrowserLibrary from "./BrowserLibrary.svelte";
  import BrowserSuggestions from "./BrowserSuggestions.svelte";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { findInBrowser } from "@solus/contracts/browser-library";
  import type { LibraryLocation } from "../../contexts/browser/library.store.svelte";

  interface Props {
    location: LibraryLocation;
    copyPage: (temporary: boolean) => void;
    pageKey: string;
    page: BrowserPage;
    statedViewport: BrowserViewport;
    scale: number;
    onNavigate: (action: "back" | "forward" | "reload") => void;
    onGoto: (url: string) => void;
    onRefused: (problem: string) => void;
    onViewport: (request: BrowserViewportRequest) => void;
    onAppearance: (appearance: BrowserAppearance) => void;
    onClearProfile: () => void;
    onOpenDevTools?: (() => void) | undefined;
    onOpenExternal?: (() => void) | undefined;
    annotating: boolean;
    onToggleAnnotating: () => void;
    capture?: Snippet;
    profile?: Snippet;
    control: Snippet;
  }

  let {
    location,
    copyPage,
    pageKey,
    page,
    statedViewport,
    scale,
    onNavigate,
    onGoto,
    onRefused,
    onViewport,
    onAppearance,
    onClearProfile,
    onOpenDevTools,
    onOpenExternal,
    annotating,
    onToggleAnnotating,
    capture,
    profile,
    control,
  }: Props = $props();

  let editing = $state(false);
  let draft = $state("");
  const parts = $derived(addressParts(page.url));
  const loading = $derived(page.loadState === "loading");

  let addressForm = $state<HTMLFormElement>();
  let addressInput = $state<HTMLInputElement>();
  let suggestions = $state<BrowserSuggestions>();
  let library = $state<BrowserLibrary>();
  let finding = $state(false);
  let text = $state("");
  let notice = $state("");
  let search = $state<HTMLInputElement>();

  export function bookmark() { library?.bookmark(); }
  export function history() { library?.history(); }
  function focusFind(input: HTMLInputElement) { input.select(); }
  export function find() {
    editing = false;
    finding = true;
    search?.select();
  }

  async function match(backwards = false) {
    if (!text) return;
    try {
      const result = await browserStore.interact(pageKey, findInBrowser(text, backwards));
      notice = !result.ok ? result.message ?? "Find failed" : result.value === "true" ? "" : "No match";
    } catch {
      notice = "Find failed";
    }
    search?.focus();
  }

  export function beginEditing() {
    finding = false;
    draft = page.url;
    editing = true;
    void tick().then(() => addressInput?.focus());
  }

  function commit(event: SubmitEvent) {
    event.preventDefault();
    const value = suggestions?.choice() ?? draft;
    const problem = addressProblem(value);
    if (problem) {
      onRefused(problem);
      return;
    }
    const url = navigableAddress(value);
    editing = false;
    if (url && url !== page.url) onGoto(url);
  }

  const APPEARANCE_ORDER: BrowserAppearance[] = ["system", "light", "dark"];
  const nextAppearance = $derived(
    APPEARANCE_ORDER[
      (APPEARANCE_ORDER.indexOf(page.appearance) + 1) % APPEARANCE_ORDER.length
    ],
  );
</script>

<div
  class="@container/toolbar relative flex shrink-0 flex-wrap items-center gap-x-1.5 border-b border-[var(--hairline)] pr-2 pl-1.5"
>
  <div class="flex h-[2.625rem] min-w-0 flex-1 items-center gap-1.5 @max-[46rem]/toolbar:basis-full">
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <span {...props} class="inline-flex shrink-0">
          <button
            type="button"
            class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) disabled:pointer-events-none disabled:opacity-30"
            disabled={!page.canGoBack}
            aria-label="Back"
            onclick={() => onNavigate("back")}
          >
            <ChevronLeft class="size-3.5" />
          </button>
        </span>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content side="bottom" value="Go back" />
  </TooltipUI.Root>
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <span
          {...props}
          class="inline-flex shrink-0 @max-[26rem]/toolbar:hidden"
        >
          <button
            type="button"
            class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) disabled:pointer-events-none disabled:opacity-30"
            disabled={!page.canGoForward}
            aria-label="Forward"
            onclick={() => onNavigate("forward")}
          >
            <ChevronRight class="size-3.5" />
          </button>
        </span>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content side="bottom" value="Go forward" />
  </TooltipUI.Root>
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) disabled:pointer-events-none disabled:opacity-30"
          aria-label="Reload"
          onclick={() => onNavigate("reload")}
        >
          <RotateCw class="size-3.5" />
        </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content side="bottom" value="Reload browser" />
  </TooltipUI.Root>

  {#if editing}
    <form
      bind:this={addressForm}
      class="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-[0.625rem] px-2.5 shadow-[0_0_0_.5px_color-mix(in_oklch,var(--primary)_45%,transparent)]"
      onsubmit={commit}
    >
      <input
        bind:this={addressInput}
        class="text-workspace-chrome min-w-0 flex-1 bg-transparent text-(--solus-text-primary) outline-none"
        spellcheck="false"
        autocomplete="off"
        aria-label="Browser address"
        bind:value={draft}
        onfocus={(event) => event.currentTarget.select()}
        onblur={(event) => { if (!(event.relatedTarget instanceof Element && event.relatedTarget.closest("[data-browser-suggestions]"))) editing = false; }}
        onkeydown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            suggestions?.move(event.key === "ArrowDown" ? 1 : -1);
            return;
          }
          if (event.key !== "Escape") return;
          // Spent here: the same press would otherwise close the pane too.
          event.stopPropagation();
          editing = false;
        }}
      />
    </form>
  {:else}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class="flex h-7 min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-[0.625rem] px-2.5 text-left shadow-[0_0_0_.5px_color-mix(in_oklch,var(--foreground)_13%,transparent)] transition-shadow hover:shadow-[0_0_0_.5px_color-mix(in_oklch,var(--foreground)_20%,transparent)]"
            aria-label="Browser address: {page.url}. Click to edit."
            onclick={beginEditing}
          >
            {#if parts.secure}
              <Lock class="size-3 shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
            {:else}
              <LockOpen class="size-3 shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
            {/if}
            <span class="text-workspace-chrome min-w-0 truncate">
              <span class="text-(--solus-text-tertiary)">{parts.scheme}</span><span
                class="text-(--solus-text-primary)">{parts.host}</span
              ><span class="text-(--solus-text-tertiary)">{parts.path}</span>
            </span>
          </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content
        side="bottom"
        value="Edit browser address"
      />
    </TooltipUI.Root>
  {/if}

  {@render control()}
  </div>
  <div class="flex min-w-0 items-center gap-1.5 @max-[46rem]/toolbar:h-9 @max-[46rem]/toolbar:basis-full @max-[46rem]/toolbar:pb-1.5">
  <BrowserViewportChip
    viewport={statedViewport}
    {scale}
    {onViewport}
  />

  <span class="inline-flex min-w-0 shrink @max-[46rem]/toolbar:mr-auto">
    {@render profile?.()}
  </span>

  <div class="mx-0.5 h-4 w-px shrink-0 bg-[var(--hairline-strong)]"></div>

  {#if onOpenDevTools}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) disabled:pointer-events-none disabled:opacity-30 {page.devToolsOpen
              ? 'bg-[color-mix(in_oklch,var(--primary)_14%,transparent)] text-[var(--primary)] hover:bg-[color-mix(in_oklch,var(--primary)_14%,transparent)] hover:text-[var(--primary)]'
              : ''}"
            aria-label="Open DevTools"
            aria-pressed={page.devToolsOpen}
            onclick={onOpenDevTools}
          >
            <SquareTerminal class="size-3.5" />
          </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content
        side="bottom"
        value={page.devToolsOpen
          ? "DevTools are open — close them to let Solus drive this page"
          : "Open Chromium DevTools"}
      />
    </TooltipUI.Root>
  {/if}

  {@render capture?.()}

  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) disabled:pointer-events-none disabled:opacity-30 {annotating
            ? 'bg-[color-mix(in_oklch,var(--primary)_14%,transparent)] text-[var(--primary)] hover:bg-[color-mix(in_oklch,var(--primary)_14%,transparent)] hover:text-[var(--primary)]'
            : ''}"
          aria-pressed={annotating}
          aria-label="Annotate this page"
          onclick={onToggleAnnotating}
        >
          <Highlighter class="size-3.5" />
        </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content
      side="bottom"
      value="Annotate this page"
    />
  </TooltipUI.Root>

  <div
    class="mx-0.5 h-4 w-px shrink-0 bg-[var(--hairline-strong)] @max-[34rem]/toolbar:hidden"
  ></div>

  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) disabled:pointer-events-none disabled:opacity-30 @max-[34rem]/toolbar:hidden"
          aria-label="Appearance: {page.appearance}. Switch to {nextAppearance}."
          onclick={() => onAppearance(nextAppearance)}
        >
          {#if page.appearance === "dark"}
            <Moon class="size-3.5" />
          {:else if page.appearance === "light"}
            <Sun class="size-3.5" />
          {:else}
            <SunMoon class="size-3.5" />
          {/if}
        </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content
      side="bottom"
      value="Rendering as {page.appearance} — switch to {nextAppearance}"
    />
  </TooltipUI.Root>

  {#if !page.temporaryId}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) disabled:pointer-events-none disabled:opacity-30 @max-[38rem]/toolbar:hidden"
          aria-label="Clear this browser profile's cookies and storage"
          onclick={onClearProfile}
        >
          <Eraser class="size-3.5" />
        </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content
      side="bottom"
      value="Clear browser data — signs this profile's browser pages out"
    />
  </TooltipUI.Root>

  {/if}
  {#if onOpenExternal}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) disabled:pointer-events-none disabled:opacity-30 @max-[36rem]/toolbar:hidden"
            aria-label="Open this address in your default browser"
            onclick={onOpenExternal}
          >
            <ExternalLink class="size-3.5" />
          </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content
        side="bottom"
        value="Open in your default browser"
      />
    </TooltipUI.Root>
  {/if}

  {#key pageKey + loginOrigin(page.url)}
    <BrowserPageMenu
      {location}
      bind:library
      onOpen={onGoto}
      active={{ pageKey, page, copyPage, find, secure: parts.secure }}
    />
  {/key}
  </div>

  {#key pageKey}
    <div
      class="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 overflow-hidden"
      class:browser-loadbar--loading={loading}
      role="progressbar"
      aria-label="Loading the browser page"
      aria-hidden={!loading}
    >
      <span class="browser-loadbar__fill absolute inset-0 origin-left bg-[var(--primary)]"
      ></span>
    </div>
  {/key}
</div>

<style>
  .browser-loadbar__fill {
    opacity: 0;
    transition:
      transform 180ms ease-out,
      opacity 240ms ease-out 180ms;
  }

  .browser-loadbar--loading .browser-loadbar__fill {
    opacity: 1;
    transition: none;
    animation: browser-loadbar-trickle 10s cubic-bezier(0.1, 0.6, 0.2, 1) forwards;
  }

  @keyframes browser-loadbar-trickle {
    from {
      transform: scaleX(0);
    }
    to {
      transform: scaleX(0.9);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .browser-loadbar__fill {
      transition: none;
    }

    .browser-loadbar--loading .browser-loadbar__fill {
      animation: none;
      opacity: 0.5;
    }
  }
</style>
{#if !page.temporaryId && editing && addressForm && draft && draft !== page.url}
  <BrowserSuggestions
    bind:this={suggestions}
    {location}
    anchor={addressForm}
    query={draft}
    onDismiss={() => editing = false}
    onOpen={(url) => { editing = false; onGoto(url); }}
  />
{:else if finding}
  <form class="text-workspace-chrome flex shrink-0 items-center gap-3 border-b border-[var(--hairline)] px-3 py-1.5" onsubmit={(event) => { event.preventDefault(); void match(); }}>
    <input bind:this={search} class="min-w-0 flex-1 rounded-md bg-[var(--wash-1)] px-2 py-1" placeholder="Find in page" aria-label="Find in page" maxlength="512" bind:value={text} use:focusFind onkeydown={(event) => {
      if (event.key === "Escape") { event.stopPropagation(); finding = false; }
      if (event.key === "Enter" && event.shiftKey) { event.preventDefault(); void match(true); }
    }} />
    <span aria-live="polite">{notice}</span>
    <button type="button" onclick={() => match(true)}>Previous</button>
    <button>Next</button>
    <button type="button" onclick={() => finding = false}>Done</button>
  </form>
{/if}
