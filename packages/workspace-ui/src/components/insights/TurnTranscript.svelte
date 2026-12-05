<script lang="ts">
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import { ChevronDown as CaretDownIcon, User as UserIcon } from "@lucide/svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import FencedBlock from "../conversation/FencedBlock.svelte";
  import CodeSpan from "../ui/CodeSpan.svelte";
  import CopyButton from "../ui/CopyButton.svelte";
  import {
    exchangeMeta,
    transcriptAsText,
    transcriptIsEmpty,
    type TranscriptPane,
    type TranscriptRole,
  } from "./lib/turn-transcript";

  interface Props {
    panes: TranscriptPane[];
  }

  let { panes }: Props = $props();

  const markdownRenderers = { code: FencedBlock, codespan: CodeSpan };

  const ask = $derived(panes.find((pane) => pane.role === "prompt") ?? null);
  const answer = $derived(panes.find((pane) => pane.role === "response") ?? null);
  const instructions = $derived(panes.find((pane) => pane.role === "system") ?? null);
  const empty = $derived(transcriptIsEmpty(panes));
  const meta = $derived(exchangeMeta(panes));

  let instructionsOpen = $state(false);
  const expandedRoles = new SvelteSet<TranscriptRole>();

  function toggleExpanded(role: TranscriptRole): void {
    if (expandedRoles.has(role)) expandedRoles.delete(role);
    else expandedRoles.add(role);
  }

  const cutRoles = new SvelteSet<TranscriptRole>();

  function probeCut(node: HTMLElement, role: TranscriptRole) {
    const measure = () => {
      if (expandedRoles.has(role)) return;
      if (node.scrollHeight > node.clientHeight + 1) cutRoles.add(role);
      else cutRoles.delete(role);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    return { destroy: () => observer.disconnect() };
  }
</script>

{#snippet body(pane: TranscriptPane, collapsed: string, alignEnd = false)}
  {@const expanded = expandedRoles.has(pane.role)}
  {@const cut = cutRoles.has(pane.role)}
  <div
    class="{expanded
      ? 'scrollbar-on-hover max-h-[42rem] overflow-y-auto overscroll-contain pr-2'
      : `${collapsed} overflow-hidden`} {cut && !expanded ? 'transcript-cut' : ''}"
    use:probeCut={pane.role}
  >
    {#if pane.role === "prompt"}
      <p class="transcript-text m-0 whitespace-pre-wrap text-pretty select-text">
        {pane.text}
      </p>
    {:else}
      <div
        class="transcript-text prose min-w-0 {pane.role ===
        'system'
          ? 'text-muted-foreground'
          : ''}"
      >
        <SvelteMarkdown
          source={pane.text}
          renderers={markdownRenderers}
          sanitizeUrl={markdownSanitizeUrl}
        />
      </div>
    {/if}
  </div>

  {#if cut || expanded}
    <button
      type="button"
      class="mt-1.5 flex h-7 cursor-pointer items-center gap-1.5 rounded px-2 text-insights-chrome text-muted-foreground transition-colors select-none hover:bg-[var(--wash-1)] hover:text-foreground {alignEnd
        ? 'ml-auto'
        : ''}"
      aria-expanded={expanded}
      onclick={() => toggleExpanded(pane.role)}
    >
      {expanded ? "Show less" : "Show more"}
      <CaretDownIcon
        size={10}
        style="transition:transform 150ms ease;transform:rotate({expanded ? 180 : 0}deg)"
      />
    </button>
  {/if}

  {#if pane.truncated}
    <p class="m-0 mt-2 text-insights-chrome text-muted-foreground">
      Stored text was capped{pane.chars
        ? ` — ${pane.chars.toLocaleString()} characters were sent`
        : ""}.
    </p>
  {/if}
{/snippet}

{#snippet roleLine(pane: TranscriptPane, alignEnd = false)}
  <div class="flex h-5 items-center gap-1.5 text-insights-chrome {alignEnd ? 'justify-end' : ''}">
    <span class="flex shrink-0 items-center gap-1.5 text-muted-foreground">
      {#if pane.mark === "user"}
        <UserIcon size={12} aria-hidden="true" />
      {:else}
        <ProviderMark mark={pane.mark} />
      {/if}
      {pane.label}
    </span>
    {#if pane.text}
      <CopyButton text={pane.text} title={pane.copyTitle} iconOnly />
    {/if}
    <span
      class="h-px flex-1 bg-[var(--hairline)]"
      class:order-first={alignEnd}
      aria-hidden="true"
    ></span>
  </div>
{/snippet}

<section
  class="overflow-hidden rounded-xl bg-card shadow-[shadow:var(--insights-card-shadow)]"
  aria-label="Summary"
>
  <header
    class="flex h-10 items-center gap-2.5 px-5 text-insights-chrome shadow-[inset_0_-0.5px_0_var(--hairline)]"
  >
    <h2 class="m-0 shrink-0 text-insights-summary font-medium">Summary</h2>
    <span class="flex-1"></span>
    {#if meta}
      <span class="shrink-0 truncate text-muted-foreground tabular-nums">{meta}</span>
    {/if}
    {#if !empty}
      <CopyButton text={transcriptAsText(panes)} title="Copy the whole turn" iconOnly />
    {/if}
  </header>

  <div class="flex flex-col gap-4 px-5 pt-3.5 pb-5">
    {#if ask}
      <div class="flex flex-col items-end gap-1.5">
        {@render roleLine(ask, true)}
        {#if ask.text}
          <div
            class="max-w-[41.25rem] min-w-0 rounded-2xl bg-[color-mix(in_oklch,var(--foreground)_2%,transparent)] px-3.5 py-2.5"
          >
            {@render body(ask, "max-h-52", true)}
          </div>
        {:else}
          <p class="m-0 max-w-[76ch] text-right text-insights-chrome leading-relaxed text-muted-foreground">
            {ask.emptyNote}
          </p>
        {/if}
      </div>
    {/if}

    {#if answer}
      <div class="flex min-w-0 flex-col gap-1.5">
        {@render roleLine(answer)}
        {#if answer.text}
          {@render body(answer, "max-h-[26rem]")}
        {:else}
          <p class="m-0 max-w-[76ch] text-insights-chrome leading-relaxed text-muted-foreground text-pretty">
            {answer.emptyNote}
          </p>
        {/if}
      </div>
    {/if}
  </div>

  {#if instructions}
    <div class="shadow-[inset_0_0.5px_0_var(--hairline)]">
      <div class="flex h-9 items-center gap-2 pr-3 pl-2.5 text-insights-chrome">
        <button
          type="button"
          class="flex h-7 min-w-0 flex-1 overflow-hidden cursor-pointer items-center gap-2 rounded px-2 text-left text-muted-foreground transition-colors select-none hover:bg-[var(--wash-1)] hover:text-foreground"
          aria-expanded={instructionsOpen}
          onclick={() => (instructionsOpen = !instructionsOpen)}
        >
          <CaretDownIcon
            size={10}
            style="flex-shrink:0;opacity:0.55;transition:transform 150ms ease;transform:rotate({instructionsOpen
              ? 0
              : -90}deg)"
          />
          <span class="shrink-0">{instructions.label}</span>
          {#if instructions.meta}
            <span class="truncate tabular-nums">{instructions.meta}</span>
          {/if}
          {#if !instructions.text}
            <span class="truncate">not recorded</span>
          {/if}
        </button>
        {#if instructions.text}
          <CopyButton text={instructions.text} title={instructions.copyTitle} iconOnly />
        {/if}
      </div>

      {#if instructionsOpen}
        <div class="px-5 pb-4">
          {#if instructions.text}
            {@render body(instructions, "max-h-72")}
          {:else}
            <p class="m-0 max-w-[76ch] text-insights-chrome leading-relaxed text-muted-foreground text-pretty">
              {instructions.emptyNote}
            </p>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</section>

<style>
  .transcript-text {
    font-size: var(--text-insights-summary);
    line-height: 1.7;
  }
  .transcript-text :global(h1) {
    font-size: var(--text-insights-summary-heading);
  }
  .transcript-text :global(h2),
  .transcript-text :global(h3),
  .transcript-text :global(h4),
  .transcript-text :global(h5),
  .transcript-text :global(h6),
  .transcript-text :global(table) {
    font-size: var(--text-insights-summary);
  }

  .transcript-cut {
    mask-image: linear-gradient(to bottom, black calc(100% - 3rem), transparent);
  }
</style>
