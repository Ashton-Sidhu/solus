<script lang="ts">
  import { Bookmark as BookmarkIcon, Check as CheckIcon, ChevronDown as CaretDownIcon, Clock as ClockIcon, Search as SearchIcon, X as RemoveIcon } from "@lucide/svelte";
  import type { AppCallTerm } from "@solus/contracts/apps";
  import QueryBar from "../../insights/QueryBar.svelte";
  import QueryHistoryMenu from "../../insights/QueryHistoryMenu.svelte";
  import { Button } from "../../ui/button";
  import { Input } from "../../ui/input";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import { CALL_RANGE_CHOICES, QUICK_QUERIES, type CallKind, type CallRange, type QuickQuery } from "./lib/activity";
  import { callTermLabel, parseCallQuery } from "./lib/call-query";

  interface Props {
    kind: CallKind;
    text: string;
    applied: string;
    range: CallRange;
    chips: AppCallTerm[];
    history: { id: string; text: string; at: number }[];
    onText: (text: string) => void;
    onRun: (text: string) => void;
    onRange: (range: CallRange) => void;
    onQuick: (query: QuickQuery) => void;
    onRemoveChip: (index: number) => void;
  }
  let { kind, text, applied, range, chips, history, onText, onRun, onRange, onQuick, onRemoveChip }: Props = $props();

  const problemId = $props.id();
  const problem = $derived(parseCallQuery(text).problem);
  const canRun = $derived(!problem && (text.trim() !== "" || applied !== ""));
  const rangeLabel = $derived(CALL_RANGE_CHOICES.find((choice) => choice.value === range)?.label ?? "");
  let field = $state<HTMLInputElement | null>(null);

  function submit() {
    if (!canRun) return;
    onRun(text);
    field?.focus({ preventScroll: true });
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape" && text) {
      event.preventDefault();
      event.stopPropagation();
      onText("");
    }
  }
</script>

<div class="flex min-w-0 flex-col gap-2" data-testid="app-call-query">
  <QueryBar {canRun} onRun={submit}>
    {#snippet leading()}
      <SearchIcon class="ml-1.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
    {/snippet}
    <Input
      bind:ref={field}
      bare
      mic
      class="text-insights-query"
      value={text}
      oninput={(event) => onText(event.currentTarget.value)}
      onkeydown={onKeydown}
      spellcheck={false}
      autocomplete="off"
      placeholder="Search calls by operation, caller, or error"
      aria-label="Search this app’s calls"
      aria-invalid={problem !== null}
      aria-describedby={problem ? problemId : undefined}
      data-testid="app-call-query-field"
    />
    {#snippet actions()}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              {...props}
              type="button"
              class="flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-insights-chrome whitespace-nowrap text-foreground transition-[background-color,color,scale] hover:bg-[var(--wash-1)] active:scale-[0.96] data-[state=open]:bg-[var(--wash-1)]"
              aria-label="Time range: {rangeLabel}"
            >
              <ClockIcon size={15} class="opacity-70" aria-hidden="true" />
              <span class="tabular-nums @max-[34rem]/pane:hidden">{rangeLabel}</span>
              <CaretDownIcon size={8} class="opacity-50 @max-[34rem]/pane:hidden" aria-hidden="true" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-44">
          {#each CALL_RANGE_CHOICES as choice (choice.value)}
            <DropdownMenu.Item onSelect={() => onRange(choice.value)}>
              <span class="min-w-0 flex-1 truncate">{choice.label}</span>
              {#if choice.value === range}<CheckIcon size={11} class="text-(--primary)" aria-hidden="true" />{/if}
            </DropdownMenu.Item>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="icon-sm" class="rounded-lg text-muted-foreground aria-expanded:bg-[var(--wash-2)] pointer-coarse:tap-area" title="Quick searches" aria-label="Quick searches">
              <BookmarkIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
            </Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content side="bottom" align="end" sideOffset={8} class="w-56">
          {#each QUICK_QUERIES as quick (quick.label)}
            <DropdownMenu.Item onSelect={() => onQuick(quick)}>
              <span class="min-w-0 flex-1 truncate">{quick.label}</span>
              {#if "kind" in quick ? quick.kind === kind : "text" in quick && quick.text === applied}
                <CheckIcon class="size-3.5 text-primary" aria-hidden="true" />
              {/if}
            </DropdownMenu.Item>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <QueryHistoryMenu {history} onOpen={(entry) => onRun(entry.text)} empty="Searches for this app appear here until you leave Activity." />
    {/snippet}
  </QueryBar>
  {#if problem}
    <p id={problemId} class="m-0 px-2 text-insights-chrome text-(--failure)">{problem}</p>
  {/if}
  {#if chips.length}
    <div class="flex min-w-0 flex-wrap items-center gap-1.5">
      {#each chips as chip, index (`${chip.field}:${chip.value}`)}
        <span class="flex h-6 max-w-64 min-w-0 items-center gap-1 overflow-hidden rounded-md bg-[var(--wash-2)] pr-0.5 pl-2 text-insights-chrome text-foreground" data-testid="app-call-chip">
          <span class="truncate">{callTermLabel(chip)}</span>
          <button
            type="button"
            class="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-[var(--wash-3)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label="Remove the filter {callTermLabel(chip)}"
            onclick={() => onRemoveChip(index)}
          >
            <RemoveIcon size={12} aria-hidden="true" />
          </button>
        </span>
      {/each}
    </div>
  {/if}
</div>
