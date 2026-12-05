<script lang="ts">
  import { Plus as PlusIcon } from "@lucide/svelte";
  import { SvelteMap } from "svelte/reactivity";
  import type { IssueMoveTarget } from "@solus/contracts/task-types";
  import type { Issue } from "../../contexts/tasks/task.svelte";
  import { boardViewId, buildBoard, moveTargetFor, type BoardView } from "./lib/tasks-api";
  import { taskBoardCard } from "./lib/tasks-list-view";
  import { orderColumn } from "./lib/board-order";
  import { BoardDrag, type DropTarget } from "./lib/board-drag.svelte";
  import { boardOrder } from "./board-order.store.svelte";
  import TaskBoardCard from "./TaskBoardCard.svelte";
  import TaskStatusGlyph from "./TaskStatusGlyph.svelte";

  interface Props {
    tasks: Issue[];
    view: BoardView;
    canReorder: boolean;
    selectedKey: string | null;
    onOpen: (task: Issue) => void;
    onMoveTask: (task: Issue, target: IssueMoveTarget) => void;
    runningSessionsFor: (taskId: string) => number;
    homeFor?: (taskId: string) => string | null;
    now: number;
    onContextMenu?: (event: MouseEvent, task: Issue) => void;
    onAddInColumn?: (columnId: string) => void;
  }
  let {
    tasks,
    view,
    canReorder,
    selectedKey,
    onOpen,
    onMoveTask,
    runningSessionsFor,
    homeFor,
    now,
    onContextMenu,
    onAddInColumn,
  }: Props = $props();

  const PAGE = 25;
  const revealed = new SvelteMap<string, number>();

  const orderKey = $derived(boardViewId(view));
  const ranks = $derived(boardOrder.ranksFor(orderKey));
  const columns = $derived(
    buildBoard(tasks, view).map((col) => {
      const ordered = orderColumn(col.tasks, ranks);
      const cards = ordered.slice(0, revealed.get(col.id) ?? PAGE);
      return { ...col, ordered, cards, hidden: ordered.length - cards.length };
    }),
  );

  const columnOf = $derived(
    new Map(
      columns.flatMap((col) => col.ordered.map((task) => [task.id, col.id] as const)),
    ),
  );

  function idsIn(columnId: string): string[] {
    return columns.find((col) => col.id === columnId)?.cards.map((task) => task.id) ?? [];
  }

  const drag = new BoardDrag({
    columns: () => columns.map((col) => col.id),
    idsIn,
    onDrop: (taskId, _from, target) => move(taskId, target),
  });

  const dragged = $derived(
    drag.drag ? (tasks.find((task) => task.id === drag.drag?.taskId) ?? null) : null,
  );

  $effect(() => () => drag.destroy());

  function acceptsDrop(columnId: string, taskId: string | undefined): boolean {
    if (!taskId) return canReorder;
    if (columnOf.get(taskId) === columnId) return canReorder;
    return moveTargetFor(view, columnId) !== null;
  }

  function move(taskId: string, target: DropTarget) {
    const task = tasks.find((candidate) => candidate.id === taskId);
    if (!task || !acceptsDrop(target.columnId, taskId)) return;

    if (canReorder) {
      const cards = idsIn(target.columnId).filter((id) => id !== taskId);
      boardOrder.setColumnOrder(orderKey, [
        ...cards.slice(0, target.index),
        taskId,
        ...cards.slice(target.index),
      ]);
    }
    const moveTarget = moveTargetFor(view, target.columnId);
    if (columnOf.get(taskId) !== target.columnId && moveTarget) onMoveTask(task, moveTarget);
  }

  function moveByKey(taskId: string, key: string): boolean {
    const columnId = columnOf.get(taskId);
    if (columnId === undefined) return false;
    const here = idsIn(columnId);
    const at = here.indexOf(taskId);

    if (key === "ArrowUp" || key === "ArrowDown") {
      if (!canReorder) return true;
      const to = key === "ArrowUp" ? at - 1 : at + 1;
      if (to < 0 || to >= here.length) return true;
      move(taskId, { columnId, index: to });
    } else {
      const order = columns.map((col) => col.id);
      const next = order[order.indexOf(columnId) + (key === "ArrowLeft" ? -1 : 1)];
      if (next === undefined) return true;
      move(taskId, { columnId: next, index: Math.min(at, idsIn(next).length) });
    }
    drag.flash(taskId);
    return true;
  }

  function moveToColumn(taskId: string, index: number) {
    const column = columns[index];
    if (!column || columnOf.get(taskId) === column.id) return;
    move(taskId, { columnId: column.id, index: 0 });
    drag.flash(taskId);
  }
</script>

<div
  class="text-xs flex min-h-0 flex-1 items-stretch gap-3 overflow-x-auto overflow-y-hidden pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:h-0"
>
  {#each columns as col (col.id)}
    {@const isTarget =
      !!drag.drag &&
      drag.target?.columnId === col.id &&
      acceptsDrop(col.id, drag.drag.taskId)}
    {@const cards = col.cards.filter((task) => task.id !== drag.drag?.taskId)}
    <div
      class="flex h-full min-h-0 max-w-[20.625rem] min-w-[14.75rem] flex-1 basis-[16.125rem] flex-col"
    >
      <div class="flex h-8 shrink-0 items-center gap-[7px] pr-1 pl-[3px]">
        <TaskStatusGlyph category={col.category} />
        <span class="truncate font-normal" title={col.label}>{col.label}</span>
        <span class="tabular-nums text-muted-foreground opacity-[.65]">
          {col.ordered.length}
        </span>
        <span class="flex-1"></span>
        {#if onAddInColumn && moveTargetFor(view, col.id)}
          <button
            type="button"
            class="flex size-5 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground opacity-50 transition-[background-color,opacity] duration-150 hover:bg-[var(--wash-2)] hover:opacity-100 focus-visible:bg-[var(--wash-2)] focus-visible:opacity-100 focus-visible:outline-none"
            onclick={() => onAddInColumn?.(col.id)}
            aria-label={`New issue in ${col.label}`}
            title={`New issue in ${col.label}`}
          >
            <PlusIcon size={11} weight="bold" />
          </button>
        {/if}
      </div>

      <div
        class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto rounded-2xl p-1.5 pb-5 transition-[background-color,box-shadow] duration-150 [scrollbar-width:none] [&::-webkit-scrollbar]:w-0 {isTarget
          ? 'bg-[color-mix(in_oklch,var(--primary)_5%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--primary)_32%,transparent)]'
          : drag.drag
            ? 'bg-[var(--wash-1)] shadow-[inset_0_0_0_.5px_color-mix(in_oklch,var(--foreground)_7%,transparent)]'
            : ''}"
        use:drag.column={col.id}
      >
        {#each cards as task, index (task.id)}
          {#if isTarget && drag.target?.index === index}
            <div
              class="shrink-0 rounded-2xl border border-dashed border-[color-mix(in_oklch,var(--primary)_45%,transparent)] bg-[color-mix(in_oklch,var(--primary)_6%,transparent)]"
              style:height="{drag.drag?.height}px"
            ></div>
          {/if}
          <div use:drag.card={task.id}>
            <TaskBoardCard
              card={taskBoardCard(task, runningSessionsFor(task.id), now, homeFor)}
              selected={selectedKey === task.id}
              flashing={drag.flashId === task.id}
              {canReorder}
              onSelect={() => {
                if (drag.swallowsClick()) return;
                onOpen(task);
              }}
              onMoveToColumn={(index) => moveToColumn(task.id, index)}
              onMove={(key) => moveByKey(task.id, key)}
              onContextMenu={(event) => onContextMenu?.(event, task)}
              onPress={(event) => drag.press(event, task.id, col.id)}
            />
          </div>
        {/each}

        {#if isTarget && (drag.target?.index ?? 0) >= cards.length}
          <div
            class="shrink-0 rounded-2xl border border-dashed border-[color-mix(in_oklch,var(--primary)_45%,transparent)] bg-[color-mix(in_oklch,var(--primary)_6%,transparent)]"
            style:height="{drag.drag?.height}px"
          ></div>
        {/if}

        {#if cards.length === 0 && !isTarget}
          <div
            class="flex h-14 shrink-0 items-center justify-center rounded-2xl border border-dashed border-[var(--hairline-strong)]  text-muted-foreground opacity-60"
          >
            Empty
          </div>
        {/if}

        {#if col.hidden > 0}
          <button
            type="button"
            class="flex h-7 w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 bg-transparent  text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:bg-[var(--wash-2)] focus-visible:text-foreground focus-visible:outline-none"
            onclick={() => revealed.set(col.id, col.cards.length + PAGE)}
          >
            Show more
            <span class="tabular-nums opacity-70">{col.hidden}</span>
          </button>
        {/if}
      </div>
    </div>
  {/each}
</div>

{#if drag.drag && dragged}
  <div
    class="text-xs pointer-events-none fixed z-50 rotate-[1.6deg] opacity-[.97] drop-shadow-[0_22px_44px_rgba(24,20,16,.28)]"
    style:left="{drag.drag.x - drag.drag.offsetX}px"
    style:top="{drag.drag.y - drag.drag.offsetY}px"
    style:width="{drag.drag.width}px"
  >
    <TaskBoardCard
      card={taskBoardCard(dragged, runningSessionsFor(dragged.id), now, homeFor)}
      floating
      onSelect={() => {}}
      onMoveToColumn={() => {}}
      onMove={() => false}
      onPress={() => {}}
    />
  </div>
{/if}
