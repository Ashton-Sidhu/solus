<script lang="ts">
  import { onMount } from "svelte";
  import type { Issue } from "@solus/contracts/task-types";
  import { getWorkspaceContext } from "../../contexts";
  import { issuesOfTab, linkTabToTask } from "../../contexts/workspace/session-task-link";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import * as Command from "../ui/command";
  import SessionLinkPicker from "./SessionLinkPicker.svelte";
  import { matchesSearch } from "../../lib/search-match";
  import TaskIcon from "../ui/TaskIcon.svelte";
  import { taskPickerSections } from "../tasks/lib/task-picker-sections";
  import { taskRef } from "../tasks/lib/tasks-api";
  import {
    ProviderTaskSearch,
    tasksOnlyFound,
  } from "../../lib/provider-task-search.svelte";

  interface Props {
    tabId: string;
    onClose: () => void;
    anchor?: HTMLElement | null;
  }

  let { tabId, onClose, anchor = null }: Props = $props();

  const session = getWorkspaceContext();
  let query = $state("");
  const linkedIds = $derived(new Set(issuesOfTab(session, tabId).map((task) => task.id)));
  const matchingTasks = $derived(
    session.issuesStore.tasks.filter(
      (task) => task.category !== "done" && !linkedIds.has(task.id) && matchesSearch(`${task.title} ${task.reference ?? ""} ${task.id}`, query),
    ),
  );
  const sections = $derived(taskPickerSections(matchingTasks));
  const providerSearch = new ProviderTaskSearch((text) => session.issuesStore.search(text));
  const foundTasks = $derived(tasksOnlyFound(providerSearch.results, matchingTasks).filter((task) => !linkedIds.has(task.id)));

  let linkingTaskId = $state<string | null>(null);

  onMount(() => {
    void session.issuesStore.ensureLoaded();
  });

  function close(): void {
    const targetTabId = tabId;
    onClose();
    requestInputFocus({ tabId: targetTabId });
  }

  async function pick(task: Issue): Promise<void> {
    if (linkingTaskId) return;
    linkingTaskId = task.id;
    try {
      await linkTabToTask(session, tabId, task);
      close();
    } catch (error) {
      toasts.error("Couldn't link the session to the issue", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      linkingTaskId = null;
    }
  }

  $effect(() => {
    providerSearch.request(query);
    return () => providerSearch.cancel();
  });
</script>

<SessionLinkPicker title="Link an issue" placeholder="Search issues" bind:query {anchor} onClose={close}>
  {#if !providerSearch.searching && foundTasks.length === 0}
    <Command.Empty class="px-2.5 py-3 text-center text-xs text-(--solus-text-tertiary)">
      No issues match
    </Command.Empty>
  {/if}
  {#each sections as section (section.key)}
    <Command.Group heading={section.label}>
      {#each section.tasks as task (task.id)}
        <Command.Item
          value="{task.title} {task.reference ?? ''} {task.id}"
          onSelect={() => void pick(task)}
          disabled={linkingTaskId !== null}
        >
          <TaskIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
          <span class="min-w-0 flex-1 truncate">{task.title}</span>
          <span class="shrink-0 text-(--solus-text-tertiary)">
            {linkingTaskId === task.id ? "Linking…" : taskRef(task)}
          </span>
        </Command.Item>
      {/each}
    </Command.Group>
  {/each}
  {#if foundTasks.length}
    <Command.Group heading="More results">
      {#each foundTasks as task (task.id)}
        <Command.Item
          value="found {task.id}"
          onSelect={() => void pick(task)}
          disabled={linkingTaskId !== null}
        >
          <TaskIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
          <span class="min-w-0 flex-1 truncate">{task.title}</span>
          <span class="shrink-0 text-(--solus-text-tertiary)">
            {linkingTaskId === task.id ? "Linking…" : taskRef(task)}
          </span>
        </Command.Item>
      {/each}
    </Command.Group>
  {/if}
  {#if providerSearch.searching}
    <p class="px-2.5 py-2 text-xs text-(--solus-text-tertiary)">Searching…</p>
  {:else if providerSearch.error}
    <p class="px-2.5 py-2 text-xs text-(--failure)">{providerSearch.error}</p>
  {/if}
</SessionLinkPicker>
