<script lang="ts">
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { onMount } from "svelte";
  import { MessageSquare as SessionIcon } from "@lucide/svelte";
  import { getWorkspaceContext } from "../../contexts";
  import { sessionProjectLabel } from "../../contexts/workspace/session-sidebar-rows.svelte";
  import { linkTabToTask, tabsLinkableTo } from "../../contexts/workspace/session-task-link";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { sessionTitle } from "../../lib/sessionUtils";
  import { toasts } from "../../lib/toasts";
  import * as Command from "../ui/command";
  import { MenuSearch } from "../ui/menu";
  import { searchLinkRows } from "./lib/link-picker-search";

  interface Props {
    taskId: string;
    onClose: () => void;
  }

  let { taskId, onClose }: Props = $props();

  const workspace = getWorkspaceContext();
  let query = $state("");
  const linkable = $derived(
    tabsLinkableTo(workspace, taskId).flatMap((tabId) => {
      const linked = workspace.sessionFor(tabId);
      if (!linked) return [];
      const project = sessionProjectLabel(workspace, linked);
      return [{ tabId, title: sessionTitle(linked), project: project === "~" ? "" : project }];
    }),
  );
  const rows = $derived(searchLinkRows(linkable, query, ({ title, project }) => ({ names: [title], project })));

  let linkingTabId = $state<string | null>(null);
  let dialogEl = $state<HTMLDivElement | null>(null);

  onMount(() => {
    dialogEl?.querySelector<HTMLInputElement>("input")?.focus();
  });

  function close(): void {
    onClose();
    requestInputFocus();
  }

  async function pick(tabId: string): Promise<void> {
    if (linkingTabId) return;
    linkingTabId = tabId;
    try {
      await linkTabToTask(workspace, tabId, workspace.issuesStore.get(taskId));
      close();
    } catch (error) {
      toasts.error("Couldn't link the issue to the session", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      linkingTabId = null;
    }
  }

  useScope("modal-dialog", { exclusive: true, pre: true });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  data-solus-ui
  class="pointer-events-auto fixed inset-0 z-[10008] flex items-start justify-center modal-backdrop pt-[18vh]"
  role="presentation"
  onclick={(e) => {
    if (e.target === e.currentTarget) close();
  }}
  onkeydown={(e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  }}
>
  <div
    bind:this={dialogEl}
    class="menu-surface flex w-[min(24rem,calc(100vw-2rem))] flex-col rounded-2xl bg-(--solus-menu-bg) text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)]"
    role="dialog"
    aria-label="Link issue to session"
    aria-modal="true"
  >
    <div class="px-3.5 pt-3 pb-1">
      <span class="font-medium">Link to session</span>
    </div>
    <Command.Root shouldFilter={false}>
      <MenuSearch bind:value={query} placeholder="Search by title or project" />
      <Command.List class="max-h-[18rem] overflow-y-auto p-1.5">
        {#if rows.length === 0}
          <Command.Empty class="px-2.5 py-3 text-center text-xs text-(--solus-text-tertiary)">
            {query ? "No sessions match" : "No open session to link"}
          </Command.Empty>
        {/if}
        {#each rows as row (row.tabId)}
          <Command.Item value={row.tabId} onSelect={() => void pick(row.tabId)} disabled={linkingTabId !== null}>
            <SessionIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
            <span class="min-w-0 flex-1 truncate">{row.title}</span>
            {#if linkingTabId === row.tabId}
              <span class="shrink-0 text-(--solus-text-tertiary)">Linking…</span>
            {:else if row.project}
              <span class="max-w-[40%] shrink-0 truncate text-(--solus-text-tertiary)">{row.project}</span>
            {/if}
          </Command.Item>
        {/each}
      </Command.List>
    </Command.Root>
  </div>
</div>
