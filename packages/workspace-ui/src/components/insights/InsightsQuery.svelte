<script lang="ts">
  import type { SavedMetricsQuery } from "@solus/contracts/observability-types";
  import { tick } from "svelte";
  import { cubicOut } from "svelte/easing";
  import { prefersReducedMotion } from "svelte/motion";
  import { fade } from "svelte/transition";
  import { getWorkspaceContext, runtime } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { insightsStore as store, type QueryForm, type QueryRunRecord } from "./insights.store.svelte";
  import { presetsFor, type InsightsPreset } from "./lib/insights-queries";
  import type { SqlEditorSources } from "./lib/sql-editor-extensions";
  import type { TimeRange } from "./lib/time-range";
  import QueryConsole from "./QueryConsole.svelte";
  import QuestionBar from "./QuestionBar.svelte";
  import SaveQueryDialog from "./SaveQueryDialog.svelte";
  import SchemaSheet from "./SchemaSheet.svelte";

  interface Props {
    range: TimeRange;
    placeholder: string;
    schemaRevision: number;
    onRun: () => void;
  }

  let { range, placeholder, schemaRevision, onRun }: Props = $props();

  const workspace = getWorkspaceContext();

  let queryConsole = $state<ReturnType<typeof QueryConsole> | null>(null);
  let area = $state<HTMLElement | null>(null);
  let schemaOpen = $state(false);
  let saveOpen = $state(false);

  const asked = $derived(store.asked);
  const answering = $derived(asked !== null && store.running);

  const sources: SqlEditorSources = {
    schema: () => store.schema,
    cachedValues: (column) => store.cachedValues(column),
    requestValues: (column) => store.requestValues(column),
    validate: (sql) => store.validateSql(sql),
  };

  export function focus(): void {
    queryConsole?.focusQuery();
  }

  export function toggleSchema(): void {
    schemaOpen = !schemaOpen;
  }

  export function closeTopLayer(): boolean {
    if (saveOpen) saveOpen = false;
    else if (schemaOpen) schemaOpen = false;
    else if (answering) stop();
    else return false;
    return true;
  }

  export function askAgain(): void {
    if (asked) void ask(asked.question);
  }

  export function writeSql(): void {
    store.form = "sql";
    void tick().then(focus);
  }

  function run(): void {
    onRun();
    if (store.form === "nl") void ask(store.question);
    else void store.runSql(store.sqlText);
  }

  async function ask(question: string): Promise<void> {
    await store.compileAndRun(workspace.ctx, question);
    if (!answering) await focusWhenIdle();
  }

  async function focusWhenIdle(): Promise<void> {
    await tick();
    if (runtime.shouldSuppressFocus) return;
    const focused = document.activeElement;
    if (focused === document.body || area?.contains(focused)) focus();
  }

  function stop(): void {
    void store.stopQuestion();
    void focusWhenIdle();
  }

  function runPreset(preset: InsightsPreset): void {
    onRun();
    if (preset.form === "nl") {
      store.question = preset.text;
      void ask(preset.text);
    } else {
      void store.runGenerated({ kind: "preset", presetId: preset.id });
    }
  }

  function runSaved(query: SavedMetricsQuery): void {
    onRun();
    if (query.form === "sql" && query.sql) {
      store.form = "sql";
      store.setUserSql(query.sql);
      void store.runSql(query.sql);
    } else if (query.spec) {
      void store.runSpec(query.spec);
    }
  }

  function runAgain(record: QueryRunRecord): void {
    store.form = record.form;
    if (record.form === "nl") store.question = record.text;
    else store.setUserSql(record.text);
    run();
  }

  async function saveCurrent(name: string): Promise<void> {
    try {
      await store.saveCurrent(name);
      saveOpen = false;
      toasts.success(`Saved “${name}”`);
    } catch (cause) {
      toasts.error(cause instanceof Error ? cause.message : "Could not save the query");
    }
  }

  async function insertColumn(name: string): Promise<void> {
    schemaOpen = false;
    store.form = "sql";
    await tick();
    queryConsole?.insertIntoSql(name);
  }
</script>

<div bind:this={area} class="group/query relative shrink-0" data-answering={answering}>
  {#if asked && answering}
    <div
      class="z-10 group-data-[answering=false]/query:absolute group-data-[answering=false]/query:inset-x-0 group-data-[answering=false]/query:top-0"
      out:fade={{ duration: prefersReducedMotion.current ? 0 : 240, delay: prefersReducedMotion.current ? 0 : 80, easing: cubicOut }}
    >
      <QuestionBar {asked} {range} onStop={stop} />
    </div>
  {/if}
  <div class={answering ? "hidden" : "contents"}>
    <QueryConsole
      bind:this={queryConsole}
      form={store.form}
      onFormChange={(form: QueryForm) => (store.form = form)}
      question={store.question}
      {placeholder}
      onQuestionChange={(value) => (store.question = value)}
      sqlText={store.sqlText}
      onSqlChange={(value) => store.setUserSql(value)}
      onRun={run}
      running={store.running && !store.hasPagedTurnListing}
      {schemaRevision}
      {schemaOpen}
      onOpenSchema={() => (schemaOpen = true)}
      {sources}
      savedQueries={store.savedQueries}
      history={store.history}
      presets={presetsFor(store.form, range)}
      onPreset={runPreset}
      onSaved={runSaved}
      onDeleteSaved={(id) => void store.deleteSaved(id)}
      onSaveCurrent={() => (saveOpen = true)}
      onHistory={runAgain}
    />
  </div>
</div>

{#if schemaOpen}
  <SchemaSheet schema={store.schema} onClose={() => (schemaOpen = false)} onInsertColumn={(name) => void insertColumn(name)} />
{/if}
{#if saveOpen}
  <SaveQueryDialog onClose={() => (saveOpen = false)} onSave={saveCurrent} />
{/if}
