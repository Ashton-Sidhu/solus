<script lang="ts">
  import {
    ArrowRight as RunIcon,
    LoaderCircle as RunningIcon,
    Maximize2 as ExpandIcon,
    Minimize2 as ReduceIcon,
    Table as SchemaIcon,
  } from "@lucide/svelte";
  import type { SavedMetricsQuery } from "@solus/contracts/observability-types";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { formatComboText } from "../../lib/keybindings/match";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import * as Tabs from "../ui/tabs";
  import type { QueryForm, QueryRunRecord } from "./insights.store.svelte";
  import type { InsightsPreset } from "./lib/insights-queries";
  import type { SqlEditorSources } from "./lib/sql-editor-extensions";
  import QueryHistoryMenu from "./QueryHistoryMenu.svelte";
  import SavedQueriesMenu from "./SavedQueriesMenu.svelte";
  import SqlEditor from "./SqlEditor.svelte";

  interface Props {
    form: QueryForm;
    onFormChange: (form: QueryForm) => void;
    question: string;
    placeholder: string;
    onQuestionChange: (question: string) => void;
    sqlText: string;
    onSqlChange: (sql: string) => void;
    onRun: () => void;
    running: boolean;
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
  }

  let {
    form,
    onFormChange,
    question,
    placeholder,
    onQuestionChange,
    sqlText,
    onSqlChange,
    onRun,
    running,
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
  }: Props = $props();

  let sqlEditor = $state<ReturnType<typeof SqlEditor> | null>(null);
  let largeSqlEditor = $state<ReturnType<typeof SqlEditor> | null>(null);
  let questionElement: HTMLInputElement | null = null;
  let isEditorLarge = $state(false);

  const canRun = $derived((form === "nl" ? question : sqlText).trim().length > 0 && !running);

  const FORMS: Array<{ id: QueryForm; label: string; title: string }> = [
    { id: "nl", label: "Ask", title: `Ask a question (${comboHint("insights.natural-language")})` },
    { id: "sql", label: "SQL", title: `Write SQL (${comboHint("insights.sql")})` },
  ];

  export function insertIntoSql(text: string): void {
    const editor = largeSqlEditor ?? sqlEditor;
    if (editor) editor.insertAtCursor(text);
    else onSqlChange(sqlText.trim() ? `${sqlText} ${text}` : text);
  }

  export function focusQuery(): void {
    if (form === "sql") sqlEditor?.focus();
    else questionElement?.focus({ preventScroll: true });
  }

  function keepQuestionField(element: HTMLInputElement) {
    questionElement = element;
    return () => {
      if (questionElement === element) questionElement = null;
    };
  }

  function onQuestionKey(event: KeyboardEvent): void {
    if (event.key !== "Enter" || event.isComposing || !canRun) return;
    event.preventDefault();
    onRun();
  }

  function openLargeEditor(): void {
    isEditorLarge = true;
    queueMicrotask(() => largeSqlEditor?.focus());
  }

  function closeLargeEditor(): void {
    isEditorLarge = false;
    queueMicrotask(() => sqlEditor?.focus());
  }

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => isEditorLarge });
</script>

{#snippet runButton()}
  <button
    type="button"
    class="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-(--primary) text-(--primary-foreground) outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-30 pointer-coarse:size-10"
    disabled={!canRun}
    onclick={onRun}
    title="Run ({form === 'nl' ? 'Enter' : formatComboText({ mod: true, code: 'Enter' })})"
    aria-label="Run the query"
  >
    {#if running}
      <RunningIcon class="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
    {:else}
      <RunIcon class="size-4" strokeWidth={1.75} aria-hidden="true" />
    {/if}
  </button>
{/snippet}

{#snippet schemaButton()}
  <Button
    variant="ghost"
    size="icon-sm"
    class="rounded-lg text-muted-foreground aria-expanded:bg-[var(--wash-2)] pointer-coarse:tap-area"
    aria-expanded={schemaOpen}
    aria-haspopup="dialog"
    title="Tables and columns ({comboHint('insights.schema')})"
    aria-label="Tables and columns"
    onclick={onOpenSchema}
  >
    <SchemaIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
  </Button>
{/snippet}

<section
  class="flex w-full shrink-0 gap-2.5 rounded-xl bg-(--solus-tx-card-bg) p-1.75 shadow-[0_0_0_1px_var(--hairline-strong)] transition-shadow focus-within:shadow-[0_0_0_1px_var(--hairline-strongest),0_0_0_4px_color-mix(in_oklch,var(--primary)_10%,transparent)] {form === 'sql'
    ? 'items-start'
    : 'items-center'}"
  aria-label="Query"
>
  <Tabs.Root value={form} onValueChange={(value) => onFormChange(value === "sql" ? "sql" : "nl")}>
    <Tabs.List class="h-8! rounded-lg bg-[var(--wash-2)] p-0.5 pointer-coarse:h-10!" aria-label="Query language">
      {#each FORMS as entry (entry.id)}
        <Tabs.Trigger
          value={entry.id}
          title={entry.title}
          class="h-full cursor-pointer rounded-md border-0 px-2.5 text-insights-table font-normal text-muted-foreground data-active:bg-(--solus-tx-card-bg)! data-active:text-foreground data-active:shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_11%,transparent),0_1px_3px_color-mix(in_oklch,var(--foreground)_8%,transparent)]!"
        >{entry.label}</Tabs.Trigger>
      {/each}
    </Tabs.List>
  </Tabs.Root>
  <div class="min-w-0 flex-1 [--rc-mic-right:-0.25rem]">
    {#if form === "nl"}
      <Input
        bare
        class="text-insights-query"
        {placeholder}
        value={question}
        oninput={(event) => onQuestionChange(event.currentTarget.value)}
        onkeydown={onQuestionKey}
        aria-label="Ask a question about your sessions"
        mic
        {@attach keepQuestionField}
      />
    {:else}
      <SqlEditor bind:this={sqlEditor} value={sqlText} onValueChange={onSqlChange} {onRun} {sources} {schemaRevision} />
    {/if}
  </div>
  <div class="flex h-8 shrink-0 items-center gap-0.5 pointer-coarse:h-10">
    {#if form === "sql"}
      {@render schemaButton()}
      <Button variant="ghost" size="icon-sm" class="rounded-lg text-muted-foreground pointer-coarse:tap-area @max-[44rem]:hidden" title="Open a larger editor" aria-label="Open a larger editor" onclick={openLargeEditor}>
        <ExpandIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
      </Button>
    {/if}
    <SavedQueriesMenu {presets} saved={savedQueries} {onPreset} {onSaved} onDelete={onDeleteSaved} {onSaveCurrent} />
    <QueryHistoryMenu {history} onOpen={onHistory} />
  </div>
  {@render runButton()}
</section>

{#if isEditorLarge}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    data-solus-ui
    class="fixed inset-0 z-[10020] flex items-center justify-center modal-backdrop p-6 pointer-events-auto motion-safe:animate-[backdrop-fade_140ms_ease-out]"
    role="presentation"
    onclick={(event) => {
      if (event.target === event.currentTarget) closeLargeEditor();
    }}
    onkeydown={(event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      closeLargeEditor();
    }}
  >
    <div
      class="flex max-h-[min(82vh,48rem)] w-[min(76rem,calc(100vw-4rem))] items-start gap-2.5 overflow-x-hidden overflow-y-auto rounded-2xl bg-card p-3 shadow-[shadow:0_0_0_1px_var(--hairline-strong),var(--solus-popover-shadow)]"
      data-sb
      role="dialog"
      aria-label="SQL editor"
      aria-modal="true"
    >
      <div class="min-w-0 flex-1">
        <SqlEditor bind:this={largeSqlEditor} value={sqlText} onValueChange={onSqlChange} {onRun} {sources} {schemaRevision} surface="popout" />
      </div>
      <Button variant="ghost" size="icon-sm" class="rounded-lg text-muted-foreground pointer-coarse:tap-area" title="Close the larger editor" aria-label="Close the larger editor" onclick={closeLargeEditor}>
        <ReduceIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
      </Button>
      {@render runButton()}
    </div>
  </div>
{/if}
