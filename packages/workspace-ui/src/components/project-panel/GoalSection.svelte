<script lang="ts">
  import {
    Pause as PauseIcon,
    Pen as PencilSimpleIcon,
    Play as PlayIcon,
    Trash2 as TrashIcon,
  } from "@lucide/svelte";
  import { getSessionRecords, getWorkspaceContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import { Textarea } from "../ui/textarea";
  import PanelSection from "./PanelSection.svelte";
  import {
    goalMetaLine,
    goalStatusColor,
    goalStatusLabel,
    isGoalTerminal,
    objectiveOverflows,
  } from "./lib/goal-status";
  import PanelRows from "./PanelRows.svelte";

  interface Props {
    sessionId: string;
    collapsed: boolean;
    onToggle: () => void;
    onResizePointerDown?: (event: PointerEvent) => void;
    onCleared?: () => void;
    hiddenItems: readonly string[];
  }
  let { sessionId, collapsed, onToggle, onResizePointerDown, onCleared, hiddenItems }: Props = $props();

  const workspace = getWorkspaceContext();
  const sessions = getSessionRecords();
  const session = $derived(sessions.byId[sessionId]);
  const goal = $derived(session?.goal ?? null);
  const goalStatus = $derived(
    goal && session?.run.provider === "claude-code" && session.status === "completed" ? "complete" : goal?.status,
  );
  const canMutateGoal = $derived(session?.run.provider === "codex");
  const isPaused = $derived(goalStatus === "paused");
  const isTerminal = $derived(!!goalStatus && isGoalTerminal(goalStatus));
  const budgetPercent = $derived(
    goal?.tokenBudget && goal.tokensUsed !== undefined
      ? Math.min(100, Math.round((goal.tokensUsed / goal.tokenBudget) * 100))
      : null,
  );

  const isLongObjective = $derived(!!goal && objectiveOverflows(goal.objective));
  let objectiveExpanded = $state(false);

  let isEditing = $state(false);
  let objectiveDraft = $state("");
  let confirmingClear = $state(false);
  let saving = $state(false);

  function expand() {
    if (collapsed) onToggle();
  }

  function beginEdit() {
    if (!goal) return;
    objectiveDraft = goal.objective;
    confirmingClear = false;
    isEditing = true;
    expand();
  }

  function armClear() {
    isEditing = false;
    confirmingClear = true;
    expand();
  }

  async function updateGoal(update: { objective?: string; status?: "active" | "paused" }) {
    if (!session?.agentSessionId || !goal) return;
    saving = true;
    try {
      await workspace.setThreadGoal(session.id, update);
      isEditing = false;
    } catch (error) {
      toasts.error("Couldn't update goal", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      saving = false;
      requestInputFocus();
    }
  }

  async function saveObjective() {
    const objective = objectiveDraft.trim();
    if (!objective || objective.length > 4000) return;
    await updateGoal({ objective });
  }

  async function clearGoal() {
    if (!session?.agentSessionId) return;
    saving = true;
    try {
      await workspace.clearThreadGoal(session.id);
      confirmingClear = false;
      onCleared?.();
    } catch (error) {
      toasts.error("Couldn't clear goal", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      saving = false;
      requestInputFocus();
    }
  }
</script>

{#snippet controls()}
  <span class="inline-flex min-w-0 items-center gap-1">
    {#if goal}
      <span
        class="mr-1 min-w-0 truncate font-medium uppercase"
        style:color={goalStatusColor(goalStatus ?? goal.status)}
      >
        {goalStatusLabel(goalStatus ?? goal.status)}
      </span>
    {/if}
    {#if canMutateGoal}
      <span
        class="inline-flex items-center gap-px opacity-65 transition-opacity duration-150 group-hover/section:opacity-100 group-focus-within/section:opacity-100 motion-reduce:transition-none"
      >
      <Button
        variant="ghost"
        size="icon-xs"
        class="text-(--solus-text-tertiary)"
        aria-label="Edit goal"
        title="Edit goal"
        disabled={saving || isEditing}
        onclick={(e) => {
          e.stopPropagation();
          beginEdit();
        }}
      >
        <PencilSimpleIcon size={12} />
      </Button>
      {#if !isTerminal}
        <Button
          variant="ghost"
          size="icon-xs"
          class="text-(--solus-text-tertiary)"
          aria-label={isPaused ? "Resume goal" : "Pause goal"}
          title={isPaused ? "Resume goal" : "Pause goal"}
          disabled={saving}
          onclick={(e) => {
            e.stopPropagation();
            void updateGoal({ status: isPaused ? "active" : "paused" });
          }}
        >
          {#if isPaused}<PlayIcon size={12} weight="fill" />{:else}<PauseIcon size={12} weight="fill" />{/if}
        </Button>
      {/if}
      <Button
        variant="ghost"
        size="icon-xs"
        class="text-(--solus-text-tertiary) hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20"
        aria-label="Delete goal"
        title="Delete goal"
        disabled={saving || confirmingClear}
        onclick={(e) => {
          e.stopPropagation();
          armClear();
        }}
      >
        <TrashIcon size={12} />
      </Button>
      </span>
    {/if}
  </span>
{/snippet}

<PanelSection title="Goal" sectionId="goal" {collapsed} {onToggle} {onResizePointerDown} headerExtra={controls}>
  {#if goal}
    <div class="flex flex-col gap-1.5 px-2 pb-1">
      {#if isEditing}
        <div class="flex flex-col gap-1.5">
          <!-- svelte-ignore a11y_autofocus -->
          <Textarea
            bind:value={objectiveDraft}
            maxlength={4000}
            rows={4}
            autofocus
            aria-label="Goal objective"
            class="w-full resize-y rounded-md border border-[color-mix(in_srgb,var(--solus-text-primary)_12%,transparent)] bg-transparent px-1.5 py-1 text-chrome-dense leading-5 text-(--solus-text-primary) outline-none focus:border-[color-mix(in_srgb,var(--solus-accent)_55%,transparent)]"
          />
          <div class="flex items-center justify-between gap-2">
            <span class="text-chrome-dense tabular-nums text-(--solus-text-tertiary)">
              {objectiveDraft.length} / 4,000
            </span>
            <span class="flex gap-1">
              <Button variant="ghost" size="xs" disabled={saving} onclick={() => (isEditing = false)}>Cancel</Button>
              <Button size="xs" disabled={saving || !objectiveDraft.trim()} onclick={saveObjective}>Save</Button>
            </span>
          </div>
        </div>
      {/if}
      <PanelRows section="goal" {hiddenItems}>
        {#snippet children(id)}
          {#if id === "goal.objective" && !isEditing}
            <p
              class="m-0 text-chrome-dense leading-5 text-pretty whitespace-pre-wrap text-(--solus-text-primary) {objectiveExpanded
                ? 'max-h-56 overflow-y-auto overscroll-contain'
                : 'line-clamp-6'}"
            >
              {goal.objective}
            </p>
            {#if isLongObjective}
              <button
                class="-mt-0.5 cursor-pointer self-start border-none bg-transparent p-0 text-chrome-dense text-(--solus-text-tertiary) transition-colors duration-150 hover:text-(--solus-text-primary)"
                type="button"
                onclick={() => (objectiveExpanded = !objectiveExpanded)}
              >
                {objectiveExpanded ? "Show less" : "Show more"}
              </button>
            {/if}
          {:else if id === "goal.details"}
            <div class="text-chrome-dense tabular-nums text-(--solus-text-tertiary)">{goalMetaLine(goal)}</div>
          {:else if id === "goal.budget" && goal.tokenBudget !== undefined}
            <div
              class="h-0.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--solus-text-primary)_9%,transparent)]"
              role="progressbar"
              aria-label="Token budget"
              aria-valuenow={budgetPercent ?? 0}
              aria-valuemin="0"
              aria-valuemax="100"
            >
              <div
                class="h-full rounded-full bg-(--solus-accent) transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
                style:width={`${budgetPercent ?? 0}%`}
              ></div>
            </div>
          {/if}
        {/snippet}
      </PanelRows>

      {#if confirmingClear}
        <div class="flex flex-col gap-1 rounded-md border border-destructive/20 p-1.5">
          <p class="m-0 text-chrome-dense leading-4 text-(--solus-text-tertiary)">
            Deletes this goal and its progress. This can't be undone.
          </p>
          <div class="flex justify-end gap-1">
            <Button variant="ghost" size="xs" disabled={saving} onclick={() => (confirmingClear = false)}>Keep</Button>
            <Button variant="destructive" size="xs" disabled={saving} onclick={clearGoal}>Delete</Button>
          </div>
        </div>
      {/if}
    </div>
  {/if}
</PanelSection>
