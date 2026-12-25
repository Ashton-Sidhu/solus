<script lang="ts">
  import type { Snippet } from "svelte";
  import type { AgentId } from "@solus/contracts/types";
  import type { Issue, IssueMoveTarget, IssuePriority } from "@solus/contracts/task-types";
  import { getAgentContext, getSurfaceContext } from "../../../contexts";
  import DocumentPromptEditor from "../../editor/DocumentPromptEditor.svelte";
  import GithubMarkdown from '../../github-markdown/GithubMarkdown.svelte';
  import { Button } from "../../ui/button";
  import ContentSkeleton from "../../ui/ContentSkeleton.svelte";
  import { Input } from "../../ui/input";
  import { CATEGORY_META, relativeTime } from "../lib/tasks-api";
  import {
    priorityBars,
    priorityLabel,
    statusTextColor,
    taskStateLabel,
    type TaskFieldLocks,
  } from "./lib/task-page";
  import { IssueFieldDraft } from "./lib/issue-field-draft.svelte";
  import type { TaskMoveGroup } from "./lib/task-move";
  import TaskPriorityMenu from "./TaskPriorityMenu.svelte";
  import TaskStatusMenu from "./TaskStatusMenu.svelte";

  interface Props {
    task: Issue;
    locks: TaskFieldLocks;
    bodyState: "loading" | "failed" | "ready";
    onReloadBody: () => void;
    onSaveTitle: (title: string) => Promise<boolean>;
    onSaveBody: (body: string) => Promise<boolean>;
    moveGroups: TaskMoveGroup[];
    onMove: (target: IssueMoveTarget) => void;
    onSavePriority: (priority: IssuePriority | null) => void;
    facts?: Snippet;
  }

  let {
    task,
    locks,
    bodyState,
    onReloadBody,
    onSaveTitle,
    onSaveBody,
    moveGroups,
    onMove,
    onSavePriority,
    facts,
  }: Props = $props();

  const session = getSurfaceContext();
  const agentContext = getAgentContext();
  const editorProvider = $derived<AgentId>(
    agentContext.activeMetadata?.id ?? "claude-code",
  );
  const editorCwd = $derived(session.tasksProjectCwd ?? undefined);

  const bars = $derived(priorityBars(task.priority));
  const openedAt = $derived(task.createdAt ? relativeTime(task.createdAt) : "");

  const title = new IssueFieldDraft(() => ({ issueId: task.id, text: task.title }));
  const body = new IssueFieldDraft(() => ({ issueId: task.id, text: task.body }));
  const canEditBody = $derived(locks.body === null && !!session.workspace);
  let bodyEditor: DocumentPromptEditor | undefined = $state();

  function commitTitle() {
    const next = title.value.trim();
    if (next) void title.save(next, onSaveTitle);
    else title.discard();
  }

  function commitBody() {
    void body.save(bodyEditor?.getMarkdown() ?? body.value, onSaveBody);
  }
</script>

<div class="flex flex-wrap items-center gap-x-[13px] gap-y-1 pb-[11px] text-workspace-chrome">
  <TaskStatusMenu
    groups={moveGroups}
    onSelect={onMove}
    triggerClass="-mx-1.5 inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-md px-1.5 font-normal transition-colors hover:bg-[var(--wash-2)] disabled:cursor-default disabled:hover:bg-transparent"
  >
    {#snippet trigger()}
      <span
        class="inline-flex items-center gap-1.5"
        style="color:{statusTextColor(task.category)}"
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 14 14"
          fill="none"
          stroke="currentColor"
          stroke-width="0.875"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-[13px] shrink-0"
          aria-hidden="true"><path d={CATEGORY_META[task.category].glyph} /></svg
        >
        {taskStateLabel(task)}
      </span>
    {/snippet}
  </TaskStatusMenu>

  <span
    class="h-[11px] w-px bg-[var(--hairline-strong)]"
    aria-hidden="true"
  ></span>

  <TaskPriorityMenu
    priority={task.priority}
    lock={locks.priority}
    onSelect={onSavePriority}
    triggerClass="-mx-1.5 inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-md px-1.5 font-normal text-muted-foreground transition-colors hover:bg-[var(--wash-2)] disabled:cursor-default disabled:hover:bg-transparent"
  >
    {#snippet trigger()}
      <span
        class="flex h-[9px] shrink-0 items-end gap-[1.5px]"
        aria-hidden="true"
      >
        {#each bars as bar (bar.height)}
          <span
            class="w-[2.5px] rounded-[0.0625rem]"
            style="height:{bar.height};background:{bar.background}"
          ></span>
        {/each}
      </span>
      {priorityLabel(task.priority)}
    {/snippet}
  </TaskPriorityMenu>

  {#if openedAt}
    <span
      class="h-[11px] w-px bg-[var(--hairline-strong)]"
      aria-hidden="true"
    ></span>
    <span class="text-muted-foreground opacity-75">opened {openedAt}</span>
  {/if}
</div>

{#if locks.title === null}
  <Input
    bare
    class="m-0 w-full text-2xl leading-[1.25] font-medium text-pretty outline-none"
    bind:value={() => title.value, (value) => title.edit(value)}
    onblur={commitTitle}
    onkeydown={(e) => {
      if (e.key === "Enter") e.currentTarget.blur();
      if (e.key === "Escape") {
        title.discard();
        e.currentTarget.blur();
      }
    }}
    aria-label="Issue title"
  />
{:else}
  <h1 class="m-0 text-2xl leading-[1.25] font-medium text-pretty" title={locks.title}>
    {task.title}
  </h1>
{/if}

{#if facts}
  <div class="mt-4">
    {@render facts()}
  </div>
{/if}

<div class="task-description-prose pt-[18px]">
  {#if bodyState === "loading"}
    <ContentSkeleton label="Loading description" />
  {:else if bodyState === "failed"}
    <div class="flex items-center gap-2 text-workspace-chrome text-muted-foreground">
      The description didn’t load.
      <Button variant="outline" size="sm" onclick={onReloadBody}>Try again</Button>
    </div>
  {:else if canEditBody}
    {#key task.id}
      <DocumentPromptEditor
        bind:this={bodyEditor}
        value={body.value}
        onInput={() => {
          if (!body.isEdited) body.edit(body.value);
        }}
        onValueChange={(value) => {
          if (body.isEdited) body.edit(value);
        }}
        onBlur={commitBody}
        dragHandle={false}
        placeholder="Describe the work…"
        dictation
        pluginCommands={session.pluginCommands}
        provider={editorProvider}
        workingDirectory={editorCwd}
        menuPlacement="down"
        maxHeight={4000}
      />
    {/key}
  {:else if task.body.trim()}
    <div class="prose max-w-[104ch]" title={locks.body ?? undefined}>
      <GithubMarkdown source={task.body} policy="local" />
    </div>
  {/if}
</div>
