<script lang="ts">
  import { localApi } from "@solus/client-core/local-api";
  import {
    ExternalLink as ExternalLinkIcon,
    Plus as PlusIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import type { Issue } from "@solus/contracts/task-types";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Button } from "../ui/button";
  import TaskStatusGlyph from "../tasks/TaskStatusGlyph.svelte";
  import { taskRef } from "../tasks/lib/tasks-api";

  interface Props {
    issues: readonly Issue[];
    onOpen: (task: Issue) => void;
    onUnlink?: (task: Issue) => void;
    onLink?: () => void;
  }
  let { issues, onOpen, onUnlink, onLink }: Props = $props();
</script>

<div class="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1 text-xs text-(--solus-text-tertiary)">
  <span class="font-medium">Issues</span>
  {#if issues.length}<span class="tabular-nums">{issues.length}</span>{/if}
</div>
{#each issues as task (task.id)}
  <DropdownMenu.Item
    class="group/issue items-start text-workspace-chrome"
    textValue={`${task.reference ?? ""} ${task.title}`}
    title={`Open ${task.title}`}
    aria-label={`${task.title}${task.reference ? `, ${task.reference}` : ""}`}
    onkeydown={(event) => {
      if (!onUnlink || (event.key !== "Delete" && event.key !== "Backspace")) return;
      event.preventDefault();
      onUnlink(task);
    }}
    onSelect={() => onOpen(task)}
  >
    <span class="mt-0.5 flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
      <TaskStatusGlyph category={task.category} size={13} />
    </span>
    <span class="flex min-w-0 flex-1 flex-col">
      <span class="truncate {task.category === 'done' ? 'text-muted-foreground' : 'text-foreground'}">{task.title}</span>
      {#if taskRef(task)}
        <span class="truncate text-xs tabular-nums text-muted-foreground">{taskRef(task)}</span>
      {/if}
    </span>
    <span class="hidden shrink-0 items-center gap-0.5 self-center group-hover/issue:flex group-data-highlighted/issue:flex group-focus-within/issue:flex pointer-coarse:flex">
      {#if task.url}
        <Button
          variant="ghost"
          size="icon-xs"
          tabindex={-1}
          class="size-6 text-muted-foreground hover:text-foreground"
          aria-label={`Open ${taskRef(task) || task.title} on the web`}
          title="Open on the web"
          onpointerdown={(event) => event.stopPropagation()}
          onclick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (task.url) void localApi.openExternal(task.url);
          }}
        >
          <ExternalLinkIcon size={12} aria-hidden="true" />
        </Button>
      {/if}
      {#if onUnlink}
        <Button
          variant="ghost"
          size="icon-xs"
          tabindex={-1}
          class="size-6 text-muted-foreground hover:text-(--solus-status-error)"
          aria-label={`Unlink ${taskRef(task) || task.title}`}
          title="Unlink (Delete)"
          onpointerdown={(event) => event.stopPropagation()}
          onclick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onUnlink(task);
          }}
        >
          <XIcon size={12} aria-hidden="true" />
        </Button>
      {/if}
    </span>
  </DropdownMenu.Item>
{/each}
{#if onLink}
  {#if issues.length}<DropdownMenu.Separator />{/if}
  <DropdownMenu.Item class="text-workspace-chrome" onSelect={onLink}>
    <PlusIcon />
    Link issue…
  </DropdownMenu.Item>
{/if}
