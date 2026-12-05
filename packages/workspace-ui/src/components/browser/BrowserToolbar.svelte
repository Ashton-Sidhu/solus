<script lang="ts">
  import {
    ChevronLeft,
    ChevronRight,
    Eraser,
    ExternalLink,
    Highlighter,
    Lock,
    RotateCw,
    Moon,
    Sun,
    SunMoon,
    SquareTerminal,
  } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import type {
    BrowserAppearance,
    BrowserPage,
    BrowserViewport,
    BrowserViewportRequest,
  } from "@solus/contracts/browser-types";
  import { addressProblem, navigableAddress } from "@solus/client-core/browser-address";
  import { addressParts } from "./lib/address";
  import * as TooltipUI from "../ui/tooltip";
  import BrowserPageMenu from "./BrowserPageMenu.svelte";
  import BrowserViewportChip from "./BrowserViewportChip.svelte";


  interface Props {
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
  }

  let {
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
  }: Props = $props();

  let editing = $state(false);
  let draft = $state("");
  const parts = $derived(addressParts(page.url));
  const loading = $derived(page.loadState === "loading");

  function beginEditing() {
    draft = page.url;
    editing = true;
  }

  function commit(event: SubmitEvent) {
    event.preventDefault();
    const problem = addressProblem(draft);
    if (problem) {
      onRefused(problem);
      return;
    }
    const url = navigableAddress(draft);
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
  class="@container/toolbar relative flex h-[2.625rem] shrink-0 items-center gap-1.5 border-b border-[var(--hairline)] pr-2 pl-1.5"
>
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
          <RotateCw class="size-3.5 {loading ? 'animate-spin' : ''}" />
        </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content side="bottom" value="Reload browser" />
  </TooltipUI.Root>

  {#if editing}
    <form
      class="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-[0.625rem] px-2.5 shadow-[0_0_0_.5px_color-mix(in_oklch,var(--primary)_45%,transparent)]"
      onsubmit={commit}
    >
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="text-workspace-chrome min-w-0 flex-1 bg-transparent text-(--solus-text-primary) outline-none"
        spellcheck="false"
        autocomplete="off"
        autofocus
        aria-label="Browser address"
        bind:value={draft}
        onfocus={(event) => event.currentTarget.select()}
        onblur={() => (editing = false)}
        onkeydown={(event) => {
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
            <Lock
              class="size-3 shrink-0 text-(--solus-text-tertiary) {parts.secure
                ? ''
                : 'opacity-50'}"
              aria-hidden="true"
            />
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

  <BrowserViewportChip
    viewport={statedViewport}
    {scale}
    {onViewport}
  />

  <span class="inline-flex min-w-0 shrink">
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

  <BrowserPageMenu {pageKey} {page} />

  {#if loading}
    <div
      class="browser-loadbar pointer-events-none absolute inset-x-0 -bottom-px h-0.5 overflow-hidden bg-[var(--wash-2)]"
      role="progressbar"
      aria-label="Loading the browser page"
    >
      <span class="browser-loadbar__run absolute top-0 h-0.5 bg-[var(--primary)]"
      ></span>
    </div>
  {/if}
</div>

<style>
  .browser-loadbar__run {
    animation: browser-loadbar-run 1.4s ease-in-out infinite;
  }

  @keyframes browser-loadbar-run {
    from {
      left: -38%;
      width: 38%;
    }
    to {
      left: 100%;
      width: 38%;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .browser-loadbar__run {
      left: 0;
      width: 100%;
      animation: none;
      opacity: 0.5;
    }
  }
</style>
