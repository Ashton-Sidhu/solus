<script lang="ts">
  import { snippetRuns } from "@solus/contracts/search-snippet";
  import { highlightWordRuns, type TextRun } from "../../../lib/searchHighlight";
  import TaskStatusGlyph from "../../tasks/TaskStatusGlyph.svelte";
  import { relativeTime, taskRef } from "../../tasks/lib/tasks-api";
  import { isDone } from "../../tasks/lib/tasks-list-view";
  import SessionStatusGlyph from "../SessionStatusGlyph.svelte";
  import type { AttentionState, LiveMarkFacts } from "../../../lib/sessionUtils";
  import PresenceStack from "../../presence/PresenceStack.svelte";
  import { presenceStore } from "../../../contexts/presence/presence.store.svelte";
  import { serversStore } from "../../../contexts/connections/servers.store.svelte";
  import HostOperatingSystemIcon from "../../servers/HostOperatingSystemIcon.svelte";
  import { hostIsCloud } from "../../servers/lib/managed-host";
  import ProjectFavicon from "../../ui/ProjectFavicon.svelte";
  import { groupKeyFor } from "../../../contexts";
  import { peopleOnSessions, pickerRowSessions } from "./lib/picker-presence";
  import { recordTimestamp, recordTitle } from "./lib/picker-records";
  import { recordDetail } from "./lib/picker-record-view";
  import PickerPullRequestRow from "./PickerPullRequestRow.svelte";
  import PickerRecordIcon from "./PickerRecordIcon.svelte";
  import {
    pickerSessionTitle,
    pickerSessionProject,
    pickerSessionFolder,
    pickerSessionProjectId,
    pickerSessionActivity,
    pickerSessionServerId,
    pickerSessionTaskTitle,
    type PickerEntry,
    type PickerRow,
  } from "./lib/picker-rows";

  interface Props {
    row: PickerRow;
    style: string;
    selectedIndex: number;
    query: string;
    attention: AttentionState;
    live?: LiveMarkFacts;
    onActivate: (entry: PickerEntry) => void;
    onHover: (event: PointerEvent, entry: PickerEntry) => void;
    onContextMenu: (event: MouseEvent, entry: PickerEntry) => void;
    onReachEnd: () => void;
  }
  let {
    row,
    style,
    selectedIndex,
    query,
    attention,
    live = {},
    onActivate,
    onHover,
    onContextMenu,
    onReachEnd,
  }: Props = $props();

  function readsNextPage(remaining: number): () => void {
    return () => {
      if (remaining > 0) onReachEnd();
    };
  }

  const people = $derived(
    row.kind === "header" || row.kind === "more" || row.kind === "record"
      ? []
      : peopleOnSessions(pickerRowSessions(row), (serverId, focus) => presenceStore.peopleFocusedOn(serverId, focus)),
  );

  const remoteHost = $derived.by(() => {
    if (row.kind !== "session" && row.kind !== "conversation") return null;
    const host = serversStore.hostFor(pickerSessionServerId(row));
    return host && !host.local ? host : null;
  });

  const sessionProjectKey = $derived(
    row.kind === "session" || row.kind === "conversation"
      ? groupKeyFor(pickerSessionServerId(row) ?? "", pickerSessionFolder(row))
      : null,
  );
  const sessionProjectId = $derived(
    row.kind === "session" || row.kind === "conversation" ? pickerSessionProjectId(row) : undefined,
  );
</script>

{#snippet marked(runs: TextRun[])}
  {#each runs as run, i (i)}{#if run.hit}<mark
        class="bg-(--solus-diff-find-bg) text-(--solus-diff-find-text)"
        >{run.text}</mark
      >{:else}{run.text}{/if}{/each}
{/snippet}

{#snippet hostMark()}
  {#if remoteHost}
    <span class="flex min-w-0 items-center gap-1" title={remoteHost.label} data-testid="picker-session-host">
      <HostOperatingSystemIcon
        os={"os" in remoteHost ? remoteHost.os : undefined}
        cloud={hostIsCloud(remoteHost)}
        size={11}
        class="shrink-0"
      />
      <span class="min-w-0 truncate">{remoteHost.label}</span>
    </span>
  {/if}
{/snippet}

{#snippet byline(name: string | null, when: string)}
  <span class="flex max-w-[45%] shrink-0 items-center gap-1 whitespace-nowrap text-micro tabular-nums text-(--solus-text-tertiary)">
    {#if name}<span class="min-w-0 truncate">{name}</span><span class="shrink-0">·</span>{/if}
    {#if remoteHost}{@render hostMark()}<span class="shrink-0">·</span>{/if}
    <span class="shrink-0">{when}</span>
  </span>
{/snippet}

{#if row.kind === "header"}
  <div
    class="flex h-8 select-none items-center gap-3 px-3 pt-[5px] text-chrome-shelf font-medium uppercase text-(--solus-text-tertiary)"
    {style}
  >
    <span>{row.label}</span>
    <span class="font-mono tabular-nums opacity-60">{row.count}</span>
    <span class="h-px flex-1 bg-(--solus-menu-hairline)" aria-hidden="true"></span>
    {#if row.hint}<span class="shrink-0 normal-case opacity-70">{row.hint}</span>{/if}
  </div>
{:else if row.kind === "task"}
  {@const task = row.task}
  {@const isSelected = row.entryIndex === selectedIndex}
  {@const isRunning = row.sessions.some((child) => child.attention === "running" || child.attention === "starting")}
  <div
    class="relative h-11 overflow-hidden rounded-lg"
    {style}
  >
    <button
      type="button"
      role="option"
      aria-selected={isSelected}
      data-selected={isSelected ? '' : undefined}
      class="menu-row group/row flex h-full w-full cursor-pointer items-center gap-3 overflow-hidden rounded-lg pr-3 pl-6 text-left data-[selected]:shadow-[shadow:inset_0_0_0_62rem_var(--solus-surface-hover)]! {isDone(task) ? '*:opacity-60' : ''}"
      onclick={() => onActivate(row)}
      onpointermove={(event) => onHover(event, row)}
      oncontextmenu={(event) => onContextMenu(event, row)}
    >
      <span class="flex size-[1.625rem] shrink-0 items-center justify-center text-(--solus-text-tertiary)" title={task.state.name}>
        <TaskStatusGlyph category={task.category} size={13} />
        <span class="sr-only">{task.state.name}</span>
      </span>
      <span class="min-w-0 flex-1">
        <span class="block truncate {isSelected ? 'text-(--solus-text-primary)' : 'text-(--solus-text-secondary) group-hover/row:text-(--solus-text-primary)'}"
          >{@render marked(highlightWordRuns(task.title, query))}</span
        >
        {#if row.bodySnippet}
          <span class="mt-px block truncate text-micro text-(--solus-text-tertiary)"
            >{@render marked(highlightWordRuns(row.bodySnippet, query))}</span
          >
        {:else}
          <span class="mt-px block truncate text-micro text-(--solus-text-tertiary)"
            >{@render marked(highlightWordRuns(task.reference ?? taskRef(task), row.matchedIn === "id" ? query : ""))} · {row.sessions.length
              ? `${row.sessions.length} ${row.sessions.length === 1 ? "session" : "sessions"}`
              : "no sessions yet"}</span
          >
        {/if}
      </span>
      <PresenceStack {people} size={16} max={3} />
      {#if isRunning}
        <SessionStatusGlyph attention="running" />
      {:else}
        <span class="shrink-0 whitespace-nowrap text-micro tabular-nums text-(--solus-text-tertiary)">
          {relativeTime(task.updatedAt)}
        </span>
      {/if}
    </button>
  </div>
{:else if row.kind === "more"}
  <div
    class="flex h-8 items-center px-6 text-micro text-(--solus-text-tertiary)"
    {style}
    role="status"
    {@attach readsNextPage(row.remaining)}
  >
    Loading {row.remaining} more {row.remaining === 1 ? "session" : "sessions"}…
  </div>
{:else if row.kind === "record"}
  {@const isSelected = row.entryIndex === selectedIndex}
  {@const record = row.record}
  {#if record.type === "pullRequest"}
    <div {style} data-testid="picker-record-row" data-record-type="pullRequest" onpointermove={(event) => onHover(event, row)} role="presentation">
      <PickerPullRequestRow found={record.found} rowKey={row.key} selected={isSelected} onSelect={() => onActivate(row)} />
    </div>
  {:else}
    {@const updatedAt = recordTimestamp(record)}
    <div class="relative overflow-hidden rounded-lg {record.type === 'action' ? 'h-9' : 'h-11'}" {style}>
      <button
        type="button"
        role="option"
        aria-selected={isSelected}
        data-selected={isSelected ? '' : undefined}
        data-testid="picker-record-row"
        data-record-type={record.type}
        class="menu-row group/row flex h-full w-full cursor-pointer items-center gap-3 overflow-hidden rounded-lg pr-3 pl-6 text-left data-[selected]:shadow-[shadow:inset_0_0_0_62rem_var(--solus-surface-hover)]!"
        onclick={() => onActivate(row)}
        onpointermove={(event) => onHover(event, row)}
      >
        <span class="flex size-[1.625rem] shrink-0 items-center justify-center text-(--solus-text-tertiary)">
          <PickerRecordIcon {record} size={13} />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate {isSelected ? 'text-(--solus-text-primary)' : 'text-(--solus-text-secondary) group-hover/row:text-(--solus-text-primary)'}"
            >{@render marked(highlightWordRuns(recordTitle(record), query))}</span
          >
          {#if record.type !== "action"}
            <span class="mt-px block truncate text-micro text-(--solus-text-tertiary)"
              >{@render marked(highlightWordRuns(row.passage ?? recordDetail(record), query))}</span
            >
          {/if}
        </span>
        {#if record.type === "action" && record.action.hint}
          <span class="shrink-0 whitespace-nowrap font-mono text-micro text-(--solus-text-tertiary)">{record.action.hint}</span>
        {:else if updatedAt}
          <span class="shrink-0 whitespace-nowrap text-micro tabular-nums text-(--solus-text-tertiary)">
            {relativeTime(updatedAt)}
          </span>
        {/if}
      </button>
    </div>
  {/if}
{:else}
  {@const isSelected = row.entryIndex === selectedIndex}
  <div class="relative h-11 overflow-hidden rounded-lg" {style}>
    <button
      type="button"
      role="option"
      aria-selected={isSelected}
      data-selected={isSelected ? '' : undefined}
      class="menu-row group/row flex h-full w-full cursor-pointer items-center gap-3 overflow-hidden rounded-lg pr-3 pl-6 text-left data-[selected]:shadow-[shadow:inset_0_0_0_62rem_var(--solus-surface-hover)]!"
      onclick={() => onActivate(row)}
      onpointermove={(event) => onHover(event, row)}
      oncontextmenu={(event) => onContextMenu(event, row)}
    >
      <span class="flex size-[1.625rem] shrink-0 items-center justify-center" title={pickerSessionProject(row)}>
        {#if sessionProjectKey}<ProjectFavicon projectKey={sessionProjectKey} projectId={sessionProjectId} class="size-3.5" />{/if}
      </span>
      <span class="min-w-0 flex-1">
        <span class="block truncate {attention === 'running' || attention === 'starting' || isSelected ? 'text-(--solus-text-primary)' : 'text-(--solus-text-secondary) group-hover/row:text-(--solus-text-primary)'}"
          >{@render marked(highlightWordRuns(pickerSessionTitle(row), query))}{#if row.kind === "conversation" && row.meta.shared}<span class="ml-1.5 text-micro text-(--solus-text-tertiary)" data-testid="picker-session-shared">Shared</span>{/if}{#if row.kind === "conversation" && row.meta.archived}<span class="ml-1.5 text-micro text-(--solus-text-tertiary)" data-testid="picker-session-archived">Archived</span>{/if}</span
        >
        <span class="mt-px block truncate text-micro text-(--solus-text-tertiary)"
          >{#if row.reason && row.reason.field !== "title" && row.reason.field !== "messages"}{row.reason.field === "id" ? "ID" : row.reason.field === "branch" ? "Branch" : row.reason.field === "issue" ? "Issue" : "PR"}: {@render marked(highlightWordRuns(row.reason.text, query))}{:else if row.hit}{@render marked(snippetRuns(row.hit.snippet))}{:else}{pickerSessionProject(row)}{/if}</span
        >
      </span>
      <PresenceStack {people} size={16} max={3} />
      {#if attention}<SessionStatusGlyph {attention} {live} />{/if}
      {@render byline(pickerSessionTaskTitle(row), relativeTime(pickerSessionActivity(row)))}
    </button>
  </div>
{/if}
