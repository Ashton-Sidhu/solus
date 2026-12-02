<script lang="ts">
  import * as Tooltip from "../ui/tooltip";
  import {
    ChevronDown as CaretDownIcon,
    Check as CheckIcon,
    CircleAlert as CircleAlertIcon,
    CircleCheck as CircleCheckIcon,
    CircleX as CircleXIcon,
    Clock as ClockIcon,
    GitMerge as GitMergeIcon,
    Hammer as HammerIcon,
    LoaderCircle as CircleNotchIcon,
    RefreshCw as RefreshIcon,
    ShieldCheck as ShieldCheckIcon,
    TriangleAlert as TriangleAlertIcon,
  } from "@lucide/svelte";
  import type { MergeMethod } from "@solus/contracts/types";
  import { toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import type { PullRequest } from "../../contexts/prs/pull-request.svelte";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import PrActionConfirm from "./PrActionConfirm.svelte";
  import { MERGE_METHOD_OPTIONS } from "./lib/merge-method";
  import type { MergeAction, MergeReadiness } from "./lib/merge-readiness";
  import {
    hasPrimaryMenuItems,
    prPrimaryAction,
    prPrimaryMenu,
  } from "./lib/pr-primary-action";

  /**
   * The pull request's one action in the status card: the move the readiness
   * model chose, coloured by the state it changes — merge, update the branch,
   * resolve conflicts, auto-merge, mark ready, approve waiting workflows. With no move for this viewer it
   * states where the pull request stands — merged, closed, auto-merge on,
   * checks running.
   *
   * The caret beside it holds the other ways to land: the merge method, merge
   * now in place of waiting, and auto-merge on or off.
   */
  let {
    number,
    pullRequest,
    readiness,
    onAgentAction,
    layout = "card",
  }: {
    number: number;
    /** The indexed pull request; null until the host has described it. */
    pullRequest: PullRequest | null;
    readiness: MergeReadiness | null;
    /** The moves that open a session rather than write to the host. */
    onAgentAction: (move: MergeAction) => Promise<void>;
    /** A full-width button in Review Mode, or the middle segment of the
     *  page's action capsule. */
    layout?: "card" | "capsule";
  } = $props();

  let menuOpen = $state(false);
  let triggerEl = $state<HTMLElement | null>(null);
  let running = $state<MergeAction["kind"] | "merge-now" | "disable-auto-merge" | null>(null);
  // The reader's method for this pull request, once picked from the caret.
  let picked = $state<MergeMethod | null>(null);
  let confirmOpen = $state(false);

  const action = $derived(
    pullRequest && readiness ? prPrimaryAction(pullRequest, readiness, picked) : null,
  );
  const menu = $derived(pullRequest && action ? prPrimaryMenu(pullRequest, action) : null);
  const hasMenu = $derived(!!menu && hasPrimaryMenuItems(menu));
  const filled = $derived(!!action?.move);
  const methodLabel = $derived(
    (MERGE_METHOD_OPTIONS.find((option) => option.value === menu?.method)?.label ?? "Merge commit").toLowerCase(),
  );
  const runningLabel = $derived(
    running === "merge" || running === "merge-now"
      ? "Merging…"
      : running === "update-branch"
        ? "Updating…"
        : running === "approve-workflows"
          ? "Approving…"
          : "Working…",
  );

  async function write(kind: NonNullable<typeof running>, work: () => Promise<PullRequest | void>, failure: string) {
    if (running) return;
    menuOpen = false;
    running = kind;
    try {
      await work();
    } catch (error) {
      toasts.error(failure, {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      running = null;
      requestInputFocus();
    }
  }

  function runMove(move: MergeAction) {
    const pr = pullRequest;
    if (!pr) return;
    if (move.kind === "merge") void write("merge", () => pr.merge(move.method), "Couldn't merge the pull request");
    else if (move.kind === "enable-auto-merge")
      void write("enable-auto-merge", () => pr.enableAutoMerge(move.method), "Couldn't turn on auto-merge");
    else if (move.kind === "mark-ready")
      void write("mark-ready", () => pr.updateLifecycle("ready", pr.headSha), "Couldn't mark the pull request ready");
    else if (move.kind === "update-branch")
      void write("update-branch", () => pr.updateBranch(), "Couldn't update the branch");
    else if (move.kind === "approve-workflows")
      void write("approve-workflows", async () => {
        const approved = await pr.approveWorkflowRuns(move.headSha);
        toasts.success(approved === 1 ? "1 workflow run approved" : `${approved} workflow runs approved`);
      }, "Couldn't approve the workflow runs");
    else void write(move.kind, () => onAgentAction(move), "Couldn't start the pull request action");
  }

  function activate() {
    if (action?.move) runMove(action.move);
    else if (hasMenu) menuOpen = !menuOpen;
  }

  function runConfirmedAutoMerge() {
    const pr = pullRequest;
    const method = menu?.method;
    if (!pr || !method) return;
    void write("enable-auto-merge", () => pr.enableAutoMerge(method), "Couldn't turn on auto-merge");
  }
</script>

<!-- The tone classes are the state, so they are the one choice made here: in
     the card a move is a filled button and a state a quiet ringed one in its
     own colour.

     In the capsule a move is a tint of its colour and a state is the colour
     on the text alone, so the segment says "you can act" only when you can.
     The capsule sits on the page with the header's own pill surface, so the
     tint is the one coloured thing at the foot. It is the one segment of the
     capsule that is not `shrink-0`: its label is a readiness headline of any
     length ("Conflicts with <base>"), so when the pane is tight the label
     truncates rather than pushing Comment and the agent off the capsule. -->
<div
  bind:this={triggerEl}
  data-testid="pr-primary-action"
  class="flex min-w-0 items-stretch overflow-hidden transition-[scale] duration-150 active:scale-[0.985] {layout === 'capsule'
      ? 'h-[34px] rounded-full text-workspace-chrome pointer-coarse:h-[42px]'
      : 'h-[34px] w-full rounded-[10px]'} {layout === 'capsule'
    ? !action
      ? 'text-muted-foreground'
      : action.tone === 'positive'
        ? 'text-[color-mix(in_oklch,var(--solus-art-positive)_75%,var(--foreground))]'
        : action.tone === 'primary'
          ? 'text-[color-mix(in_oklch,var(--primary)_80%,var(--foreground))]'
          : action.tone === 'negative'
            ? 'text-[color-mix(in_oklch,var(--solus-art-negative)_85%,var(--foreground))]'
            : action.tone === 'review'
              ? 'text-[color-mix(in_oklch,var(--review)_70%,var(--foreground))]'
              : 'text-muted-foreground'
    : ''} {layout === 'capsule' && filled
    ? action?.tone === 'positive'
      ? 'bg-[color-mix(in_oklch,var(--solus-art-positive)_11%,transparent)]'
      : action?.tone === 'primary'
        ? 'bg-[color-mix(in_oklch,var(--primary)_13%,transparent)]'
        : action?.tone === 'negative'
          ? 'bg-[color-mix(in_oklch,var(--solus-art-negative)_10%,transparent)]'
          : 'bg-[var(--wash-2)]'
    : ''} {layout === 'capsule'
    ? ''
    : !action
    ? 'text-muted-foreground shadow-[shadow:var(--elev-ring)]'
    : filled && action.tone === 'negative'
      ? 'bg-(--solus-art-negative) text-white'
      : filled && action.tone === 'positive'
        ? 'bg-[color-mix(in_oklch,var(--solus-art-positive)_90%,black)] text-white shadow-[0_1px_2px_-1px_color-mix(in_oklch,var(--solus-art-positive)_55%,transparent)] dark:bg-[color-mix(in_oklch,var(--solus-art-positive)_60%,black)]'
      : filled
        ? 'bg-primary text-primary-foreground shadow-[0_1px_2px_-1px_color-mix(in_oklch,var(--primary)_55%,transparent)]'
        : action.tone === 'positive'
          ? 'text-(--solus-art-positive) shadow-[shadow:var(--elev-ring)]'
          : action.tone === 'review'
            ? 'bg-[color-mix(in_oklch,var(--review)_12%,transparent)] text-[color-mix(in_oklch,var(--review)_70%,var(--foreground))]'
            : action.tone === 'negative'
              ? 'text-(--solus-art-negative) shadow-[shadow:var(--elev-ring)]'
              : 'text-muted-foreground shadow-[shadow:var(--elev-ring)]'}"
>
  <Tooltip.Root disabled={menuOpen}>
    <Tooltip.Trigger onclick={activate}>
      {#snippet child({ props })}
        <Button
          {...props}
          type="button"
          variant="ghost"
          class="inline-flex h-full min-w-0 flex-1 items-center justify-center gap-1.5 overflow-hidden rounded-none border-0 bg-transparent text-inherit shadow-none hover:text-inherit disabled:pointer-events-auto disabled:opacity-100 font-medium px-3.5 hover:bg-[color-mix(in_oklch,currentColor_10%,transparent)] aria-expanded:bg-[color-mix(in_oklch,currentColor_10%,transparent)] {action?.move || hasMenu ? 'cursor-pointer' : 'cursor-default'}"
          disabled={!!running || !action || (!action.move && !hasMenu)}
          aria-haspopup={!action?.move && hasMenu ? "menu" : undefined}
          aria-expanded={!action?.move && hasMenu ? menuOpen : undefined}
          aria-label={action ? `#${number}: ${action.title}` : `#${number}`}
        >
          {#if running}
            <CircleNotchIcon strokeWidth={1.5} class="size-4 shrink-0 animate-spin [animation-duration:0.9s]" aria-hidden="true" />
          {:else if layout === "capsule" && action}
            <!-- The glyph names the move, not the pull request, so it reads
                 before the label does. -->
            {#if action.glyph === "merge" || action.glyph === "auto-merge"}
              <GitMergeIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {:else if action.glyph === "ready"}
              <CircleCheckIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {:else if action.glyph === "update"}
              <RefreshIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {:else if action.glyph === "conflict"}
              <TriangleAlertIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {:else if action.glyph === "checks"}
              <HammerIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {:else if action.glyph === "workflows"}
              <ShieldCheckIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {:else if action.glyph === "closed"}
              <CircleXIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {:else if action.glyph === "blocked"}
              <CircleAlertIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {:else}
              <ClockIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {/if}
          {/if}
          {#if action}
            {#if layout === "capsule"}
              <!-- The capsule names the whole move while the page has room and
                   the verb alone on a narrow page; both stay in the markup. -->
              <span class="min-w-0 truncate @max-[30rem]/capsule:hidden">{running ? runningLabel : action.label}</span>
              <span class="hidden min-w-0 truncate @max-[30rem]/capsule:inline">{running ? runningLabel : action.short}</span>
            {:else}
              <span class="min-w-0 truncate">{running ? runningLabel : action.label}</span>
            {/if}
          {/if}
        </Button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Content side={layout === "capsule" ? "top" : "bottom"} value={running ? runningLabel : action?.title} />
  </Tooltip.Root>
  <!-- The caret is there only when its menu has a choice in it. In the card
       a state with a menu opens it from the label itself; the capsule shows
       the caret then too, so a menu always looks like one. -->
  {#if hasMenu && (action?.move || layout === "capsule")}
    <span class="my-1.5 w-px shrink-0 bg-current opacity-25" aria-hidden="true"></span>
    <Tooltip.Root disabled={menuOpen}>
      <Tooltip.Trigger onclick={() => (menuOpen = !menuOpen)}>
        {#snippet child({ props })}
          <Button
            {...props}
            type="button"
            variant="ghost"
            class="inline-flex h-full shrink-0 cursor-pointer items-center justify-center rounded-none border-0 bg-transparent px-0 text-inherit shadow-none hover:text-inherit pointer-coarse:tap-area w-7 hover:bg-[color-mix(in_oklch,currentColor_10%,transparent)] aria-expanded:bg-[color-mix(in_oklch,currentColor_10%,transparent)]"
            disabled={!!running}
            aria-label="More ways to merge"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <CaretDownIcon
              size={12}
              class="shrink-0 transition-transform duration-150 {menuOpen ? 'rotate-180' : ''}"
              aria-hidden="true"
            />
          </Button>
        {/snippet}
      </Tooltip.Trigger>
      <Tooltip.Content side={layout === "capsule" ? "top" : "bottom"} value="More ways to merge" />
    </Tooltip.Root>
  {/if}
</div>

{#if menu && hasMenu}
  <DropdownMenu.Root bind:open={menuOpen}>
    <DropdownMenu.Content
      customAnchor={triggerEl}
      side={layout === "capsule" ? "top" : "bottom"}
      align="end"
      sideOffset={6}
      collisionPadding={8}
      class="w-[min(18rem,calc(100vw-2rem))] [&_.menu-row]:text-workspace-chrome"
      aria-label="Merge options"
      onInteractOutside={(event) => {
        if (triggerEl?.contains(event.target as Node)) event.preventDefault();
      }}
    >
      {#if menu.methods.length > 0}
        <DropdownMenu.Label class="text-xs font-normal text-muted-foreground">Merge method</DropdownMenu.Label>
        {#each MERGE_METHOD_OPTIONS.filter((option) => menu.methods.includes(option.value)) as option (option.value)}
          <DropdownMenu.Item
            data-menu-current={menu.method === option.value ? "" : undefined}
            class="h-auto min-h-11 items-start gap-2.5 py-2"
            onSelect={() => {
              picked = option.value;
              menuOpen = false;
              requestInputFocus();
            }}
          >
            <span class="flex min-w-0 flex-1 flex-col gap-px">
              <span class="truncate font-medium text-foreground">{option.label}</span>
              <span class="truncate text-xs leading-[1.35] text-muted-foreground">{option.hint}</span>
            </span>
            {#if menu.method === option.value}
              <CheckIcon size={12} class="mt-1 shrink-0 text-(--solus-accent)" aria-hidden="true" />
            {/if}
          </DropdownMenu.Item>
        {/each}
      {/if}
      {#if menu.methods.length > 0 && (menu.mergeNow || menu.enableAutoMerge || menu.disableAutoMerge)}
        <DropdownMenu.Separator />
      {/if}
      {#if menu.mergeNow && pullRequest}
        {@const pr = pullRequest}
        {@const method = menu.method}
        <DropdownMenu.Item
          onSelect={() => void write("merge-now", () => pr.merge(method), "Couldn't merge the pull request")}
        >
          Merge now ({methodLabel})
        </DropdownMenu.Item>
      {/if}
      {#if menu.disableAutoMerge && pullRequest}
        {@const pr = pullRequest}
        <DropdownMenu.Item
          onSelect={() => void write("disable-auto-merge", () => pr.disableAutoMerge(), "Couldn't turn off auto-merge")}
        >
          Turn off auto-merge
        </DropdownMenu.Item>
      {:else if menu.enableAutoMerge}
        <DropdownMenu.Item
          onSelect={() => {
            menuOpen = false;
            confirmOpen = true;
          }}
        >
          Auto-merge when ready ({methodLabel})
        </DropdownMenu.Item>
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}

<PrActionConfirm
  bind:open={confirmOpen}
  title="Enable auto-merge?"
  description="This merges #{number} using {methodLabel} as soon as it is ready."
  confirmLabel="Enable auto-merge"
  onConfirm={runConfirmedAutoMerge}
/>
