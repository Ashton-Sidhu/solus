<script lang="ts">
  import TaskIcon from "../ui/TaskIcon.svelte";
  import {
    ExternalLink as ArrowSquareOutIcon,
    Activity as ActivityIcon,
    Check as CheckIcon,
    Copy as CopyIcon,
    Trash2 as TrashIcon,
  } from "@lucide/svelte";
  import type { Issue } from "@solus/contracts/task-types";
  import type { IssueStatusCategory } from "@solus/contracts/task-sources";
  import { askInsights } from "../insights/lib/ask-insights";
  import { getSurfaceContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as ContextMenu from "../ui/context-menu";
  import TaskStatusGlyph from "../tasks/TaskStatusGlyph.svelte";
  import { CATEGORY_META, PROVIDER_NAMES, TASK_CATEGORIES } from "../tasks/lib/tasks-api";

  interface Props {
    x: number;
    y: number;
    task: Issue;
    hasLinkedSession: boolean;
    onOpenTask: () => void;
    onOpenSource?: () => void;
    onSetStatus?: (category: IssueStatusCategory) => void;
    onDelete?: () => void;
    portalTarget?: HTMLElement | null;
    onClose: () => void;
  }

  let {
    x,
    y,
    task,
    hasLinkedSession,
    onOpenTask,
    onOpenSource,
    onSetStatus,
    onDelete,
    portalTarget = null,
    onClose,
  }: Props = $props();

  const session = getSurfaceContext();

  function openInInsights() {
    const taskId = task.id;
    onClose();
    const workspace = session.workspace;
    if (workspace) void askInsights({ kind: "task", taskId }, () => workspace.openInsights());
  }

  async function copyTaskId() {
    const id = task.id;
    onClose();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(id);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = id;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        textarea.remove();
      }
      toasts.success("Issue ID copied");
    } catch {
      toasts.error("Couldn't copy issue ID");
    }
    requestInputFocus();
  }

  function select(action: () => void) {
    action();
    onClose();
  }

</script>

<ContextMenu.Root
  onOpenChange={(open) => {
    if (!open) onClose();
  }}
>
  <ContextMenu.PointTrigger {x} {y} />
  <ContextMenu.Content
    class="min-w-48"
    portalProps={portalTarget ? { to: portalTarget } : undefined}
  >
    <ContextMenu.Item onSelect={copyTaskId}>
      <CopyIcon />
      Copy issue ID
    </ContextMenu.Item>
    <ContextMenu.Separator />

    <ContextMenu.Item onSelect={() => select(onOpenTask)}>
      <TaskIcon />
      Open issue
    </ContextMenu.Item>
    {#if onOpenSource && task.url}
      <ContextMenu.Item onSelect={() => select(onOpenSource)}>
        <ArrowSquareOutIcon />
        Open on {PROVIDER_NAMES[task.providerId]}
      </ContextMenu.Item>
    {/if}
    {#if hasLinkedSession && session.workspace}
      <ContextMenu.Item onSelect={openInInsights}>
        <ActivityIcon />
        Open in Insights
      </ContextMenu.Item>
    {/if}

    <ContextMenu.Separator />

    {#if onSetStatus}
      <ContextMenu.Sub>
        <ContextMenu.SubTrigger>
          <TaskStatusGlyph category={task.category} size={14} />
          Set status
        </ContextMenu.SubTrigger>
        <ContextMenu.SubContent>
          {#each TASK_CATEGORIES as category (category)}
            <ContextMenu.Item onSelect={() => select(() => onSetStatus?.(category))}>
              <TaskStatusGlyph {category} size={14} />
              {CATEGORY_META[category].label}
              {#if task.category === category}
                <CheckIcon class="ml-auto" />
              {/if}
            </ContextMenu.Item>
          {/each}
        </ContextMenu.SubContent>
      </ContextMenu.Sub>
    {/if}

    <ContextMenu.Separator />

    {#if onDelete}
      <ContextMenu.Item variant="destructive" onSelect={() => select(onDelete)}>
        <TrashIcon />
        Delete issue
      </ContextMenu.Item>
    {/if}
  </ContextMenu.Content>
</ContextMenu.Root>
