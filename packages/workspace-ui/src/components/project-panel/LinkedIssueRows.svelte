<script lang="ts">
  import {
    ChevronDown as CaretDownIcon,
    Clock as ClockIcon,
    Globe as GlobeIcon,
    Link as LinkIcon,
    MessageSquare as CommentIcon,
    PanelRight as PanelRightIcon,
    Plus as PlusIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { getWorkspaceContext } from "../../contexts";
  import type { Issue } from "../../contexts/tasks/task.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { relativeTime } from "../../lib/relative-time";
  import { copyText, toasts } from "../../lib/toasts";
  import PrAvatar from "../prs/PrAvatar.svelte";
  import TaskStatusGlyph from "../tasks/TaskStatusGlyph.svelte";
  import { taskRef } from "../tasks/lib/tasks-api";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import SourceLogo from "../ui/list-page/SourceLogo.svelte";
  import * as TooltipUI from "../ui/tooltip";
  import { foldLinkedIssues, issueRowFacts } from "./lib/linked-issue-rows";
  import { PANEL_ROW_ICON_SIZE } from "./MenuRow.svelte";

  interface Props {
    sessionId: string;
    mayEdit: boolean;
  }
  let { sessionId, mayEdit }: Props = $props();

  const workspace = getWorkspaceContext();
  const tasks = $derived(workspace.issuesStore.tasksForSession(sessionId));
  let expanded = $state(false);
  const fold = $derived(foldLinkedIssues(tasks, expanded));

  function openTask(task: Issue) {
    workspace.goToTask(task.id, "click");
  }

  function openFromRow(task: Issue, event: MouseEvent) {
    if ((event.metaKey || event.ctrlKey) && task.url) void localApi.openExternal(task.url);
    else openTask(task);
  }

  async function copyLink(task: Issue) {
    if (task.url && (await copyText(task.url))) toasts.success("Link copied");
  }

  async function unlink(task: Issue) {
    try {
      await task.unlinkSession(sessionId);
    } catch (error) {
      toasts.error(`Could not unlink ${taskRef(task) || task.title}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
</script>

{#each fold.shown as task (task.id)}
  {@const facts = issueRowFacts(task)}
  <div class="flex items-stretch gap-px">
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <button
            {...tooltipProps}
            type="button"
            class="flex min-h-[1.875rem] min-w-0 flex-1 cursor-pointer flex-col items-stretch gap-0.5 overflow-hidden rounded-[0.4375rem] border-none bg-transparent px-2 py-1 text-left text-(--solus-text-primary) transition-colors duration-150 hover:bg-(--solus-surface-hover) focus-visible:shadow-[0_0_0_0.125rem_color-mix(in_srgb,var(--solus-accent)_35%,transparent)] focus-visible:outline-none"
            aria-label={`Open issue ${facts.key} ${task.title}, ${task.state.name}`}
            onclick={(event) => openFromRow(task, event)}
          >
            <span class="flex min-w-0 items-start gap-2">
              <span class="inline-flex h-[1.1875rem] w-4 shrink-0 items-center justify-center"><TaskStatusGlyph category={task.category} size={PANEL_ROW_ICON_SIZE - 2} /></span>
              <span class="line-clamp-2 min-w-0 flex-1 break-words leading-[1.1875rem]">{task.title}</span>
            </span>
            <span class="flex min-w-0 items-center gap-1.5 pl-6 text-chrome-dense text-(--solus-text-tertiary)">
              {#if facts.key}<span class="shrink-0 tabular-nums">{facts.key}</span>{/if}
              <SourceLogo source={task.providerId} />
              {#if facts.assignees.length}
                <span class="flex shrink-0 items-center -space-x-1" aria-hidden="true">
                  {#each facts.assignees as person (person.login)}
                    <PrAvatar name={person.login} url={person.avatarUrl} size="size-3.5 text-[7px] ring-1 ring-background" />
                  {/each}
                </span>
                {#if facts.moreAssignees}<span class="shrink-0 tabular-nums" aria-hidden="true">+{facts.moreAssignees}</span>{/if}
              {/if}
              {#if facts.comments}
                <span class="inline-flex shrink-0 items-center gap-0.5 tabular-nums" title={facts.comments}>
                  <CommentIcon size={11} aria-hidden="true" />{task.commentCount}
                </span>
              {/if}
            </span>
          </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content side="left" align="start" class="max-w-80 flex-col items-stretch gap-1.5 px-2.5 py-2 text-left font-normal">
        <div class="flex min-w-0 items-baseline gap-1.5">
          <span class="min-w-0 truncate font-medium">{task.title}</span>
          {#if facts.key}<span class="shrink-0 tabular-nums text-(--solus-text-tertiary)">{facts.key}</span>{/if}
        </div>
        <div class="flex min-w-0 items-center gap-2 text-(--solus-text-secondary)">
          <TaskStatusGlyph category={task.category} size={12} />
          <span class="min-w-0 truncate">{task.state.name}</span>
        </div>
        <div class="flex min-w-0 items-center gap-2 text-(--solus-text-secondary)">
          {#if task.author}<PrAvatar name={task.author.login} url={task.author.avatarUrl} size="size-3.5 text-[7px]" />{/if}
          {#if task.author}<span class="min-w-0 truncate">{task.author.login}</span><span aria-hidden="true">·</span>{/if}
          <SourceLogo source={task.providerId} />
          {#if facts.scope}<span class="min-w-0 truncate">{facts.scope}</span>{/if}
        </div>
        {#if task.assignees?.length}
          <div class="flex min-w-0 items-center gap-2 text-(--solus-text-secondary)">
            <span class="shrink-0">Assignees:</span>
            <span class="min-w-0 truncate">{task.assignees.map((person) => person.login).join(", ")}</span>
          </div>
        {/if}
        {#if facts.comments}
          <div class="flex min-w-0 items-center gap-2 text-(--solus-text-secondary)">
            <CommentIcon size={12} class="shrink-0" />
            <span class="min-w-0 truncate">{facts.comments}</span>
          </div>
        {/if}
        <div class="flex min-w-0 items-center gap-2 text-(--solus-text-secondary)">
          <ClockIcon size={12} class="shrink-0" />
          <span class="min-w-0 truncate">Updated {relativeTime(task.updatedAt)}</span>
        </div>
      </TooltipUI.Content>
    </TooltipUI.Root>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class="inline-flex w-[1.625rem] shrink-0 cursor-pointer items-center justify-center rounded-[0.4375rem] border-none bg-transparent text-(--solus-text-tertiary) transition-colors duration-150 ease-[ease] hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) focus-visible:shadow-[0_0_0_0.125rem_color-mix(in_srgb,var(--solus-accent)_35%,transparent)] focus-visible:outline-none aria-expanded:bg-(--solus-surface-hover) aria-expanded:text-(--solus-text-primary)"
            aria-label="More issue actions"
            title="More issue actions"
          >
            <CaretDownIcon size={11} />
          </button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        side="bottom"
        align="end"
        sideOffset={4}
        collisionPadding={8}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          requestInputFocus();
        }}
      >
        <DropdownMenu.Item onSelect={() => openTask(task)}>
          <PanelRightIcon />
          <span class="min-w-0 flex-1 truncate">Open in Solus</span>
        </DropdownMenu.Item>
        <DropdownMenu.Item disabled={!task.url} onSelect={() => task.url && void localApi.openExternal(task.url)}>
          <GlobeIcon />
          <span class="min-w-0 flex-1 truncate">Open in browser</span>
        </DropdownMenu.Item>
        <DropdownMenu.Item disabled={!task.url} onSelect={() => void copyLink(task)}>
          <LinkIcon />
          <span class="min-w-0 flex-1 truncate">Copy link</span>
        </DropdownMenu.Item>
        {#if mayEdit}
          <DropdownMenu.Item variant="destructive" onSelect={() => void unlink(task)}>
            <XIcon />
            <span class="min-w-0 flex-1 truncate">Unlink from session</span>
          </DropdownMenu.Item>
        {/if}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
{/each}
{#if fold.hiddenCount || expanded}
  <div class="flex items-center px-0.5 text-chrome-dense text-(--solus-text-tertiary)">
    <button
      type="button"
      class="flex min-h-7 flex-1 cursor-pointer items-center gap-2 rounded-[0.4375rem] px-1.5 text-left hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) focus-visible:outline-2"
      aria-expanded={expanded}
      onclick={() => {
        expanded = !expanded;
        requestInputFocus();
      }}
      ><PlusIcon size={14} class={expanded ? "rotate-45" : ""} />{expanded
        ? "Show less"
        : `Show ${fold.hiddenCount} more ${fold.hiddenCount === 1 ? "issue" : "issues"}`}</button
    >
  </div>
{/if}
