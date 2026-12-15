<script lang="ts">
  import {
    ChevronLeft,
    CircleCheck,
    Info,
    KeyRound,
    Loader2,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
    X,
  } from "@lucide/svelte";
  import type {
    BrowserCookieSource,
    BrowserCookieSourceScan,
  } from "@solus/contracts/browser-types";
  import { onMount } from "svelte";
  import BrowserBrandMark from "./BrowserBrandMark.svelte";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { Button } from "../ui/button";
  import {
    blockedSourceDetail,
    cookieCount,
    importSummary,
    offersCookieImport,
    partitionSources,
    sourceDetail,
    type AccessStep,
    type ImportSummary,
  } from "@solus/client-core/browser-cookies";


  interface Props {
    serverId: string;
    projectRoot: string | undefined;
    profileId: string;
    profileName: string;
    modal?: boolean;
    onBack: () => void;
  }

  let {
    serverId,
    projectRoot,
    profileId,
    profileName,
    modal = false,
    onBack,
  }: Props = $props();

  let scan = $state<BrowserCookieSourceScan | null>(null);
  const sources = $derived(partitionSources(scan?.sources ?? []));
  let scanError = $state<string | null>(null);
  const groupName = $props.id();
  let backButton = $state<HTMLButtonElement | null>(null);
  let selectedId = $state<string>();
  const chosen = $derived(sources.available.find((source) => source.id === selectedId));
  const hasCookies = $derived(scan && offersCookieImport(scan));
  let importing = $state(false);
  let outcome = $state<ImportSummary | null>(null);
  let failure = $state<string | null>(null);
  let accessSourceId = $state<string | null>(null);
  let accessStep = $state<AccessStep>("idle");

  let scanToken = 0;

  onMount(() => backButton?.focus({ preventScroll: true }));

  function rescan() {
    const token = ++scanToken;
    selectedId = undefined;
    failure = null;
    scan = null;
    scanError = null;
    void browserStore
      .cookieSources(serverId)
      .then((found) => {
        if (token === scanToken) scan = found;
      })
      .catch((error: Error) => {
        if (token === scanToken) scanError = error.message;
      });
  }

  $effect(() => {
    importing = false;
    outcome = null;
    accessSourceId = null;
    rescan();
    return () => {
      scanToken += 1;
    };
  });

  function stepFor(source: BrowserCookieSource): AccessStep {
    return source.id === accessSourceId ? accessStep : "idle";
  }

  function requestAccess(source: BrowserCookieSource) {
    const token = scanToken;
    failure = null;
    void browserStore
      .requestCookieAccess(serverId, source.id)
      .then(() => {
        if (token !== scanToken) return;
        accessSourceId = source.id;
        accessStep = "requested";
      })
      .catch((error: Error) => {
        if (token === scanToken) failure = error.message;
      });
  }

  function checkAgain() {
    accessStep = "rechecked";
    rescan();
  }

  function runImport() {
    const source = chosen;
    if (!source?.importable || importing) return;
    const token = scanToken;
    importing = true;
    failure = null;
    void browserStore
      .importCookies(serverId, {
        sourceId: source.id,
        projectRoot,
        profileId,
        consent: true,
      })
      .then((result) => {
        if (token === scanToken) outcome = importSummary(result);
      })
      .catch((error: Error) => {
        if (token === scanToken) failure = error.message;
      })
      .finally(() => {
        if (token === scanToken) importing = false;
      });
  }
</script>

<div class="text-workspace-chrome @container text-(--solus-text-primary)">
  <div class="flex flex-col gap-3 p-2 @sm:gap-4 @sm:p-6">
    <div class="flex items-center gap-1.5">
      <Button
        bind:ref={backButton}
        variant="ghost"
        size="icon-sm"
        class="rounded-full text-(--solus-text-tertiary) {modal ? 'order-last -mr-1' : '-ml-1'}"
        disabled={importing}
        aria-label={modal ? "Close" : "Back to browser profiles"}
        onclick={onBack}
      >
        {#if modal}<X class="size-4" />{:else}<ChevronLeft class="size-4" />{/if}
      </Button>
      <h2 class="flex-1 font-semibold @sm:text-xl">Import cookies</h2>
    </div>

    {#if outcome}
      <div class="flex items-start gap-3" role="status">
        {#if outcome.imported}
          <CircleCheck class="size-5 shrink-0 text-(--success)" aria-hidden="true" />
        {:else}
          <Info class="size-5 shrink-0" aria-hidden="true" />
        {/if}
        <div class="space-y-1 wrap-anywhere">
          <p class="font-medium">{outcome.headline}</p>
          {#if outcome.detail}
            <p class="text-(--solus-text-secondary)">{outcome.detail}</p>
          {/if}
          {#if outcome.imported}
            <p class="text-(--solus-text-secondary)">Reload open pages to use the new cookies.</p>
          {/if}
        </div>
      </div>
      <Button class="self-end" onclick={onBack}>Done</Button>
    {:else if scanError || (scan && (!scan.supported || !scan.sources.length))}
      <p class="wrap-anywhere text-(--solus-text-secondary)" role="status">
        {scanError ?? scan?.unavailable ?? "No browser profiles found on this host."}
      </p>
      <Button variant="outline" class="self-end" onclick={rescan}>
        <RefreshCw />
        Try again
      </Button>
    {:else if !scan}
      <div class="flex items-center justify-center gap-2 py-8 text-(--solus-text-secondary)" role="status">
        <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" />
        Looking for browsers…
      </div>
    {:else}
      <p class="-mt-2 wrap-anywhere text-(--solus-text-secondary)">
        Copy cookies to <strong class="font-medium text-(--solus-text-primary)">{profileName}</strong> in Solus.
      </p>
      <fieldset class="min-w-0 space-y-2" disabled={importing}>
        <legend class="sr-only">Browser profile</legend>
        {#each sources.available as source (source.id)}
          {@const selected = selectedId === source.id}
          <label
            class="flex items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring @sm:gap-3 @sm:px-4 @sm:py-3 {selected
              ? 'border-(--solus-accent) bg-(--solus-accent-light)'
              : 'border-(--hairline-strongest) hover:bg-(--wash-2)'} {source.importable && !importing
              ? 'cursor-pointer'
              : 'cursor-default'}"
          >
            <BrowserBrandMark browser={source.browser} class="size-7 shrink-0 @sm:size-8" />
            <span class="min-w-0 flex-1">
              <span class="block font-medium wrap-anywhere">{source.label}</span>
              <span class="text-chrome-dense block text-(--solus-text-secondary)">{sourceDetail(source)}</span>
              {#if source.unlockPrompt && source.importable}
                <span class="text-chrome-dense mt-0.5 flex items-start gap-1.5 text-(--solus-text-secondary)">
                  <KeyRound class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  {source.unlockPrompt}
                </span>
              {/if}
            </span>
            <input
              class="size-4 shrink-0 cursor-inherit appearance-none rounded-full border border-(--solus-text-tertiary) checked:border-[5px] checked:border-(--solus-accent) checked:bg-popover disabled:opacity-30 forced-colors:appearance-auto"
              type="radio"
              name={groupName}
              value={source.id}
              bind:group={selectedId}
              disabled={!source.importable}
              onchange={() => (failure = null)}
            />
          </label>
        {/each}
        {#each sources.blocked as source (source.id)}
          {@const step = stepFor(source)}
          <div class="flex items-start gap-2.5 rounded-xl bg-(--wash-2) px-3 py-2.5 @sm:gap-3 @sm:px-4 @sm:py-3">
            <BrowserBrandMark browser={source.browser} class="size-7 shrink-0 grayscale @sm:size-8" />
            <div class="min-w-0 flex-1 wrap-anywhere">
              <p class="font-medium">{source.label}</p>
              <p class="text-chrome-dense text-(--solus-text-secondary)">{blockedSourceDetail(source, step)}</p>
              {#if source.canRequestAccess}
                <Button
                  variant="outline"
                  class="mt-2"
                  size="sm"
                  onclick={() => step === "idle" ? requestAccess(source) : checkAgain()}
                >
                  {#if step === "idle"}Open Settings…{:else}<RefreshCw /> Check again{/if}
                </Button>
              {/if}
            </div>
          </div>
        {/each}
      </fieldset>

      {#if hasCookies}
        <div class="text-chrome-dense flex items-start gap-2 text-(--solus-text-secondary)">
          <ShieldCheck class="mt-0.5 size-4 shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
          <p class="wrap-anywhere">
            Agents using <strong class="font-medium">{profileName}</strong> can access sites where you’re signed in.
            Clear the profile’s browser data to remove the cookies.
          </p>
        </div>
      {/if}
      {#if failure}
        <p class="flex items-start gap-2 wrap-anywhere text-(--failure)" role="alert">
          <ShieldAlert class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {failure}
        </p>
      {/if}
      <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
        <Button variant="ghost" disabled={importing} onclick={onBack}>Cancel</Button>
        {#if hasCookies}
          <Button
            class="h-8.5 bg-[color:var(--solus-text-primary)] px-3.5 text-[color:var(--solus-container-bg)] hover:opacity-85"
            disabled={!chosen || importing}
            onclick={runImport}
          >
            {#if importing}
              <Loader2 class="motion-safe:animate-spin" aria-hidden="true" />
              Importing…
            {:else}
              Import {chosen ? cookieCount(chosen.importable) : "cookies"}
            {/if}
          </Button>
        {:else}
          <Button variant="outline" onclick={rescan}><RefreshCw /> Scan again</Button>
        {/if}
      </div>
    {/if}
  </div>
</div>
