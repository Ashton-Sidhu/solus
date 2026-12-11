<script lang="ts">
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import {
    ArrowRight as ArrowRightIcon,
    Bookmark as BookmarkSimpleIcon,
    LoaderCircle as CircleNotchIcon,
    History as ClockCounterClockwiseIcon,
    Ellipsis as DotsThreeIcon,
    Maximize2 as ArrowsOutIcon,
    Minimize2 as ArrowsInIcon,
    Search as MagnifyingGlassIcon,
    Table as TableIcon,
  } from "@lucide/svelte";
  import { formatAge, formatRowCount } from "./lib/format";
  import { presetsFor, type InsightsPreset } from "./lib/insights-queries";
  import type { SqlEditorSources } from "./lib/sql-editor-extensions";
  import type { TimeRange } from "./lib/time-range";
  import type { QueryForm, QueryRunRecord } from "./insights.store.svelte";
  import type { SavedMetricsQuery } from "@solus/contracts/observability-types";
  import type { OrganizationQuestion } from "./lib/organization-insights";
  import SavedQueryContextMenu from "./SavedQueryContextMenu.svelte";
  import SqlEditor from "./SqlEditor.svelte";
  import TimeRangePicker from "./TimeRangePicker.svelte";
  import { Input } from "../ui/input";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { formatComboText } from "../../lib/keybindings/match";

  interface Props {
    form: QueryForm;
    onFormChange: (form: QueryForm) => void;
    question: string;
    onQuestionChange: (question: string) => void;
    sqlText: string;
    onSqlChange: (sql: string) => void;
    onRun: (form?: QueryForm) => void;
    running: boolean;
    range: TimeRange;
    onRangeChange: (range: TimeRange) => void;
    resultNote: string;
    schemaRevision: number;
    schemaOpen: boolean;
    onOpenSchema: () => void;
    sources: SqlEditorSources;
    savedQueries: SavedMetricsQuery[];
    history: QueryRunRecord[];
    presets: InsightsPreset[];
    onPreset: (preset: InsightsPreset) => void;
    onSaved: (query: SavedMetricsQuery) => void;
    onDeleteSaved: (id: string) => void;
    onSaveCurrent: () => void;
    onHistory: (run: QueryRunRecord) => void;
    organizationQuestions?: OrganizationQuestion[] | null;
    onOrganizationQuestion?: (question: OrganizationQuestion) => void;
  }

  let {
    form,
    onFormChange,
    question,
    onQuestionChange,
    sqlText,
    onSqlChange,
    onRun,
    running,
    range,
    onRangeChange,
    resultNote,
    schemaRevision,
    schemaOpen,
    onOpenSchema,
    sources,
    savedQueries,
    history,
    presets,
    onPreset,
    onSaved,
    onDeleteSaved,
    onSaveCurrent,
    onHistory,
    organizationQuestions = null,
    onOrganizationQuestion,
  }: Props = $props();

  let focused = $state(false);
  let panel = $state<"none" | "history">("none");
  let now = $state(Date.now());
  let sqlEditor = $state<ReturnType<typeof SqlEditor> | null>(null);
  let popoutSqlEditor = $state<ReturnType<typeof SqlEditor> | null>(null);
  let questionEl: HTMLInputElement | null = null;
  let editorPopoutOpen = $state(false);
  let popoutForm = $state<QueryForm>("sql");
  let savedMenu = $state<{ query: SavedMetricsQuery; x: number; y: number } | null>(null);

  export function insertIntoSql(text: string): void {
    if (sqlEditor) sqlEditor.insertAtCursor(text);
    else onSqlChange(sqlText.trim() ? `${sqlText} ${text}` : text);
  }

  export function focusQuery(): void {
    if (form === "sql") sqlEditor?.focus();
    else questionEl?.focus({ preventScroll: true });
  }

  function keepQuestionField(isPopout: boolean) {
    return (element: HTMLInputElement) => {
      if (isPopout) return;
      questionEl = element;
      return () => {
        if (questionEl === element) questionEl = null;
      };
    };
  }

  function canRun(queryForm: QueryForm): boolean {
    return (queryForm === "nl" ? question : sqlText).trim().length > 0 && !running;
  }

  const TABS: { id: QueryForm; label: string; title: string }[] = [
    { id: "nl", label: "Ask", title: `Natural language — ${comboHint("insights.natural-language")}` },
    { id: "sql", label: "SQL", title: `SQL — ${comboHint("insights.sql")}` },
  ];

  $effect(() => {
    if (panel !== "history") return;
    const interval = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(interval);
  });

  function onKey(event: KeyboardEvent, isPopout: boolean, queryForm: QueryForm): void {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      runFrom(isPopout, queryForm);
    }
  }

  function openSavedMenu(query: SavedMetricsQuery, event: MouseEvent): void {
    event.preventDefault();
    savedMenu = { query, x: event.clientX, y: event.clientY };
  }

  function openSavedMenuAt(query: SavedMetricsQuery, element: HTMLElement): void {
    const rect = element.getBoundingClientRect();
    savedMenu = { query, x: rect.left, y: rect.bottom + 4 };
  }

  function toggleHistory(): void {
    panel = panel === "history" ? "none" : "history";
  }

  function openEditorPopout(): void {
    popoutForm = form;
    editorPopoutOpen = true;
    queueMicrotask(() => popoutSqlEditor?.focus());
  }

  function runFrom(isPopout: boolean, queryForm: QueryForm): void {
    if (isPopout && queryForm === "nl") editorPopoutOpen = false;
    onRun(queryForm);
  }

  function closeEditorPopout(): void {
    editorPopoutOpen = false;
    queueMicrotask(() => sqlEditor?.focus());
  }

  const consoleShadow = $derived(
    focused
      ? "0 0 0 .5px var(--hairline-strongest), 0 0 0 3px color-mix(in oklch,var(--primary) 13%,transparent)"
      : "var(--insights-card-shadow)",
  );

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => editorPopoutOpen });
</script>

{#snippet consoleSurface(isPopout: boolean)}
{@const activeForm = isPopout ? popoutForm : form}
{@const surfacePresets = isPopout ? presetsFor(activeForm, range) : presets}
<section
  class="w-full shrink-0 overflow-hidden bg-card {isPopout ? 'rounded-none' : 'rounded-xl'}"
  style="box-shadow:{consoleShadow}"
  aria-label="Query console"
>
  {#snippet languageSegment()}
    <div
      class="flex h-6.5 shrink-0 items-center gap-0.5 rounded-lg bg-[var(--wash-1)] p-0.5"
      role="tablist"
      aria-label="Query language"
    >
      {#each TABS as tab (tab.id)}
        <button
          type="button"
          role="tab"
          aria-selected={activeForm === tab.id}
          title={tab.title}
          class="flex h-5.5 cursor-pointer items-center rounded-md px-2 text-insights-chrome font-medium transition-[background-color,color]"
          style="color:{activeForm === tab.id
            ? 'var(--foreground)'
            : 'var(--muted-foreground)'};background:{activeForm === tab.id
            ? 'var(--card)'
            : 'transparent'};box-shadow:{activeForm === tab.id ? 'var(--elev-ring)' : 'none'}"
          onclick={() => (isPopout ? (popoutForm = tab.id) : onFormChange(tab.id))}
        >
          {tab.label}
        </button>
      {/each}
    </div>
  {/snippet}

  {#snippet runButton()}
    <button
      type="button"
      class="flex size-7.5 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-(--primary) text-(--primary-foreground) transition-[scale,opacity] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-30 disabled:active:scale-100"
      disabled={!canRun(activeForm)}
      onclick={() => runFrom(isPopout, activeForm)}
      title={`Run — ${formatComboText({ mod: true, code: "Enter" })}`}
      aria-label="Run the query"
    >
      {#if running}
        <CircleNotchIcon
          size={12}
          class="animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      {:else}
        <ArrowRightIcon size={12} weight="bold" aria-hidden="true" />
      {/if}
    </button>
  {/snippet}

  {#snippet runningSweep()}
    {#if running}
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-px overflow-hidden" aria-hidden="true">
        <div class="running-sweep h-full w-1/3 bg-(--primary)"></div>
      </div>
    {/if}
  {/snippet}

  {#if activeForm === "nl"}
    <div class="relative flex h-12 items-center gap-2.5 pr-2 pl-2.5">
      {@render languageSegment()}
      <MagnifyingGlassIcon size={12} class="shrink-0 text-muted-foreground opacity-70" />
      <div class="flex min-w-0 flex-1 items-center">
        <div class="min-w-0 flex-1 [--rc-mic-right:-0.25rem]">
          <Input
            bare
            class="text-insights-query"
            placeholder="Which sessions were slowest after 21:00?"
            value={question}
            oninput={(event) => onQuestionChange(event.currentTarget.value)}
            onkeydown={(event) => onKey(event, isPopout, activeForm)}
            onfocus={() => (focused = true)}
            onblur={() => (focused = false)}
            aria-label="Ask a question about your sessions"
            mic
            {@attach keepQuestionField(isPopout)}
          />
        </div>
        <div class="flex shrink-0 items-center gap-2.5">
          <TimeRangePicker {range} {onRangeChange} />
          {@render runButton()}
        </div>
      </div>
      {@render runningSweep()}
    </div>
  {:else}
    <div
      class="relative flex items-start gap-2.5 py-2 pr-2 pl-2.5"
      onfocusin={() => (focused = true)}
      onfocusout={() => (focused = false)}
    >
      {@render languageSegment()}
      <div class="min-w-0 flex-1">
        {#if isPopout}
          <SqlEditor
            bind:this={popoutSqlEditor}
            value={sqlText}
            onValueChange={onSqlChange}
            onRun={() => onRun(activeForm)}
            {sources}
            {schemaRevision}
            surface="popout"
          />
        {:else}
          <SqlEditor
            bind:this={sqlEditor}
            value={sqlText}
            onValueChange={onSqlChange}
            onRun={() => onRun(activeForm)}
            {sources}
            {schemaRevision}
          />
        {/if}
      </div>
      <TimeRangePicker {range} {onRangeChange} />
      {@render runButton()}
      {@render runningSweep()}
    </div>
  {/if}

  <div
    class="flex h-7.5 items-center gap-1 px-2 shadow-[inset_0_0.5px_0_var(--hairline)]"
  >
    <div class="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto" data-sb>
      {#each surfacePresets as preset (preset.id)}
        <button
          type="button"
          title={preset.description}
          class="h-6 shrink-0 cursor-pointer rounded-md px-2 text-insights-chrome whitespace-nowrap text-muted-foreground outline-none transition-[background-color,color,box-shadow,scale] hover:bg-[var(--wash-1)] hover:text-foreground hover:shadow-[shadow:var(--elev-ring)] focus-visible:bg-[var(--wash-1)] focus-visible:text-foreground focus-visible:shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--primary)_38%,transparent),0_0_0_2px_color-mix(in_oklch,var(--primary)_9%,transparent)] active:scale-[0.96]"
          onclick={() => onPreset(preset)}>{preset.label}</button
        >
      {/each}
      {#if surfacePresets.length > 0 && savedQueries.length > 0}
        <span class="mx-1 h-3.5 w-px shrink-0 bg-(--hairline)" aria-hidden="true"></span>
      {/if}
      {#each savedQueries as saved (saved.id)}
        <div
          class="group/saved flex h-6 shrink-0 items-center rounded-md pr-0.5 transition-[background-color,box-shadow] hover:bg-[var(--wash-1)] hover:shadow-[shadow:var(--elev-ring)]"
          oncontextmenu={(event) => openSavedMenu(saved, event)}
          role="group"
        >
          <button
            type="button"
            class="flex h-6 cursor-pointer items-center gap-1.5 rounded-md pr-1 pl-2 text-insights-chrome whitespace-nowrap transition-[scale] active:scale-[0.96]"
            title="Run “{saved.name}”"
            onclick={() => onSaved(saved)}
          >
            <BookmarkSimpleIcon
              size={10}
              weight="fill"
              class="shrink-0 text-(--primary) opacity-70"
              aria-hidden="true"
            />
            <span class="max-w-40 truncate">{saved.name}</span>
          </button>
          <button
            type="button"
            class="flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-[opacity,color] group-hover/saved:opacity-100 hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-60"
            aria-haspopup="menu"
            title="More actions"
            aria-label="Actions for saved query {saved.name}"
            onclick={(event) => openSavedMenuAt(saved, event.currentTarget)}
          >
            <DotsThreeIcon size={12} weight="bold" aria-hidden="true" />
          </button>
        </div>
      {/each}
    </div>
    <span
      class="flex min-w-0 shrink items-center gap-1.5 pl-1 text-insights-chrome text-muted-foreground"
    >
      <span class="truncate" aria-live="polite">{resultNote}</span>
    </span>
    <button
      type="button"
      class="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-[background-color,color,scale] hover:bg-[var(--wash-1)] hover:text-foreground active:scale-[0.96]"
      onclick={isPopout ? closeEditorPopout : openEditorPopout}
      title={isPopout ? "Return to Insights" : "Open the query console in a focused view"}
      aria-label={isPopout ? "Close focused query console" : "Open query console"}
    >
      {#if isPopout}
        <ArrowsInIcon size={12} aria-hidden="true" />
      {:else}
        <ArrowsOutIcon size={12} aria-hidden="true" />
      {/if}
    </button>
    <button
      type="button"
      class="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--wash-1)] hover:text-foreground"
      onclick={onSaveCurrent}
      title="Save this query"
      aria-label="Save this query"><BookmarkSimpleIcon size={12} /></button
    >
    <button
      type="button"
      class="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--wash-1)] hover:text-foreground"
      style="color:{panel === 'history' ? 'var(--foreground)' : 'var(--muted-foreground)'}"
      aria-expanded={panel === "history"}
      title="Queries you have run"
      aria-label="Query history"
      onclick={toggleHistory}><ClockCounterClockwiseIcon size={12} /></button
    >
    <button
      type="button"
      class="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--wash-1)] hover:text-foreground"
      style="color:{schemaOpen ? 'var(--foreground)' : 'var(--muted-foreground)'}"
      aria-expanded={schemaOpen}
      aria-haspopup="dialog"
      title={`What you can query — ${comboHint("insights.schema")}`}
      aria-label="Schema"
      onclick={onOpenSchema}><TableIcon size={12} /></button
    >
  </div>


  {#if panel === "history"}
    <div class="overflow-hidden shadow-[inset_0_0.5px_0_var(--hairline)]">
      {#if history.length === 0}
        <p class="px-2.5 py-2.5 text-insights-chrome text-muted-foreground">
          Queries you run appear here for the rest of the session.
        </p>
      {:else}
        {#each history as run, index (run.id)}
          <button
            type="button"
            class="grid h-7.5 w-full cursor-pointer grid-cols-[1fr_4.75rem_3.625rem_3.375rem] items-center gap-3 px-2.5 text-left transition-colors hover:bg-[var(--wash-1)]"
            style="box-shadow:{index ? 'inset 0 0.5px 0 var(--hairline)' : 'none'}"
            onclick={() => onHistory(run)}
          >
            <span class="truncate text-insights-chrome">{run.text.replace(/\s+/g, " ")}</span>
            <span class="text-right text-insights-chrome tabular-nums text-muted-foreground"
              >{formatRowCount(run.rowCount)}</span
            >
            <span class="text-right text-insights-chrome tabular-nums text-muted-foreground"
              >{run.tookMs}ms</span
            >
            <span class="text-right text-insights-chrome tabular-nums text-muted-foreground"
              >{formatAge(run.at, now)}</span
            >
          </button>
        {/each}
      {/if}
    </div>
  {/if}

</section>
{/snippet}

{#if organizationQuestions}
  <section
    class="flex h-12 w-full shrink-0 items-center gap-1 overflow-hidden rounded-xl bg-card pr-2 pl-2"
    style="box-shadow:var(--insights-card-shadow)"
    aria-label="Organization questions"
  >
    <div class="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto" data-sb>
      {#each organizationQuestions as question (question.id)}
        <button
          type="button"
          title={question.description}
          class="h-6 shrink-0 cursor-pointer rounded-md px-2 text-insights-chrome whitespace-nowrap text-muted-foreground outline-none transition-[background-color,color,scale] hover:bg-[var(--wash-1)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96]"
          onclick={() => onOrganizationQuestion?.(question)}>{question.label}</button
        >
      {/each}
    </div>
    <TimeRangePicker {range} {onRangeChange} />
  </section>
{:else}
  {@render consoleSurface(false)}
{/if}

{#if editorPopoutOpen}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    data-solus-ui
    class="fixed inset-0 z-[10020] flex items-center justify-center modal-backdrop p-6 pointer-events-auto motion-safe:animate-[backdrop-fade_140ms_ease-out]"
    role="presentation"
    onclick={(event) => {
      if (event.target === event.currentTarget) closeEditorPopout();
    }}
    onkeydown={(event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeEditorPopout();
      }
    }}
  >
    <div
      class="sql-popout-enter max-h-[min(82vh,48rem)] w-[min(76rem,calc(100vw-4rem))] overflow-x-hidden overflow-y-auto rounded-2xl border-[0.0625rem] border-(--solus-popover-border) bg-card shadow-[0_0_0_0.5px_var(--hairline-strongest),0_0_0_3px_color-mix(in_oklch,var(--primary)_11%,transparent),var(--solus-popover-shadow),inset_0_0.0625rem_0_rgba(255,255,255,0.14),0_1.75rem_3.125rem_-1.125rem_rgba(0,0,0,0.24),0_4.375rem_8.125rem_-3.125rem_rgba(0,0,0,0.34)] [.dark_&]:shadow-[0_0_0_0.5px_var(--hairline-strongest),0_0_0_3px_color-mix(in_oklch,var(--primary)_13%,transparent),var(--solus-popover-shadow),inset_0_0.0625rem_0_rgba(255,255,255,0.06),0_1.75rem_3.125rem_-1.125rem_rgba(0,0,0,0.45),0_4.375rem_8.125rem_-3.125rem_rgba(0,0,0,0.55)]"
      data-sb
      role="dialog"
      aria-label="Focused query console"
      aria-modal="true"
    >
      {@render consoleSurface(true)}
    </div>
  </div>
{/if}

{#if savedMenu}
  {@const query = savedMenu.query}
  <SavedQueryContextMenu
    x={savedMenu.x}
    y={savedMenu.y}
    {query}
    onOpen={() => onSaved(query)}
    onDelete={() => onDeleteSaved(query.id)}
    onClose={() => (savedMenu = null)}
  />
{/if}

<style>
  .running-sweep {
    animation: running-sweep 1.1s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }

  @keyframes running-sweep {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(300%);
    }
  }

  .sql-popout-enter {
    animation: sql-popout-enter 180ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
  }

  @media (prefers-reduced-motion: reduce) {
    .running-sweep {
      animation: none;
      width: 100%;
      opacity: 0.4;
    }

    .sql-popout-enter {
      animation: none;
    }
  }

  @keyframes sql-popout-enter {
    from {
      opacity: 0;
      transform: translate3d(0, 0.25rem, 0) scale(0.985);
    }
    to {
      opacity: 1;
      transform: translate3d(0, 0, 0) scale(1);
    }
  }
</style>
