<script lang="ts">
  import {
    ExternalLink as ArrowSquareOutIcon,
    Plus as PlusIcon,
    Square as StopIcon,
  } from "@lucide/svelte";
  import type { IssueSessionLink } from "@solus/contracts/task-types";
  import { serverConnections } from "@solus/client-core/server-connections";
  import * as TooltipUI from "../../ui/tooltip";
  import {
    getSessionSidebarStore,
    getSurfaceContext,
    hosts,
    isAgentRunningStatus,
    presenceStore,
    serversStore,
  } from "../../../contexts";
  import PresenceStack from "../../presence/PresenceStack.svelte";
  import { activeTurnAuthorOf } from "../../presence/lib/presence-people";
  import SessionStatusGlyph from "../../session/SessionStatusGlyph.svelte";
  import SessionContextMenu from "../../session/SessionContextMenu.svelte";
  import HostOperatingSystemIcon from "../../servers/HostOperatingSystemIcon.svelte";
  import { hostIsCloud } from "../../servers/lib/managed-host";
  import ProviderMark from "../../ui/ProviderMark.svelte";
  import {
    attemptServerId,
    sessionTitle,
    type AttentionState,
    type LiveMarkFacts,
  } from "../../../lib/sessionUtils";
  import { taskSessionRow, type TaskSessionHost } from "./lib/task-page";
  import { runHost } from "../../../contexts/workspace/run-location";

  interface Props {
    sessions: IssueSessionLink[];
    taskTitle: string;
    onOpen: (sessionId: string) => void;
    onOpenSplit: ((sessionId: string) => void) | null;
    onStop: (sessionId: string, serverId: string) => void;
    onUnlink: (sessionId: string) => void;
    onNewSession: (() => void) | null;
    stacked?: boolean;
  }

  let {
    sessions,
    taskTitle,
    onOpen,
    onOpenSplit,
    onStop,
    onUnlink,
    onNewSession,
    stacked = false,
  }: Props = $props();

  const session = getSurfaceContext();
  const sidebarStore = session.workspace ? getSessionSidebarStore() : null;
  const now = Date.now();

  function liveFactsFor(sessionId: string, serverId: string | null, attention: AttentionState): LiveMarkFacts {
    return sidebarStore?.liveFactsOf({ sessionId, serverId }, attention) ?? {};
  }

  const CAP = 6;
  let expanded = $state(false);

  const rows = $derived(
    sessions.map((link) => {
      const taskServerId = link.issueId
        ? session.issuesStore.get(link.issueId).serverId
        : null;
      const linkServerId = attemptServerId({ link, taskServerId });
      const open = session.sessionForHostSession(link.sessionId, linkServerId ?? undefined);
      const serverId = attemptServerId({
        link,
        liveServerId: runHost(open?.run),
        taskServerId,
      });
      const host = serversStore.hostFor(serverId);
      const people = serverId
        ? presenceStore.peopleFocusedOn(serverId, { kind: "session", sessionId: link.sessionId })
        : [];
      const running = open
        ? isAgentRunningStatus(open.status)
        : session.issuesStore.isSessionRunning(serverId, link.sessionId);
      const executionServerId = serverId ? serverConnections.resolveId(serverId) : null;
      const stopServerId =
        executionServerId &&
        hosts.hasExecution(executionServerId) &&
        serversStore.readinessFor(executionServerId).readiness === "ready"
          ? executionServerId
          : null;
      const isReachable = !!host && !("unknown" in host);
      const attention: AttentionState =
        sidebarStore?.sessionAttention(serverId, link.sessionId) ?? (running ? "running" : null);
      const live = liveFactsFor(link.sessionId, serverId, attention);
      return {
        ...taskSessionRow(
          link,
          open ? sessionTitle(open) : null,
          open?.run.provider ?? null,
          running,
          now,
          taskTitle,
          host &&
            ({
              label: isReachable ? host.label : "Another machine",
              os: "os" in host ? host.os : undefined,
              cloud: hostIsCloud(host),
            } satisfies TaskSessionHost),
          taskServerId ? presenceStore.currentUserId(taskServerId) : null,
        ),
        serverId,
        isReachable,
        stopServerId,
        attention,
        live,
        people,
        activeUserId: activeTurnAuthorOf(people),
      };
    }),
  );
  const shown = $derived(expanded ? rows : rows.slice(0, CAP));

  type Row = (typeof rows)[number];

  let contextMenu = $state<{ sessionId: string; x: number; y: number } | null>(null);
  const contextMenuRow = $derived(
    contextMenu ? rows.find((row) => row.sessionId === contextMenu?.sessionId) ?? null : null,
  );

  function openContextMenu(event: MouseEvent, row: Row) {
    if (!session.workspace) return;
    event.preventDefault();
    event.stopPropagation();
    contextMenu = {
      sessionId: row.sessionId,
      x: event.clientX,
      y: event.clientY,
    };
  }

  function openContextMenuFromKeyboard(event: KeyboardEvent, row: Row): boolean {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return false;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    openContextMenu(
      new MouseEvent("contextmenu", { clientX: rect.left + 8, clientY: rect.bottom }),
      row,
    );
    event.preventDefault();
    return true;
  }
</script>

{#if stacked}
  <div class="flex flex-col gap-3 pt-3.5">
    {#if !rows.length}
      <div class="px-1 py-3.5 text-muted-foreground">
        No session has worked on this issue yet. Start one to run an agent against this issue
        with the work linked back here.
      </div>
    {:else}
      {#each rows as row (row.sessionId)}
        <div
          class="overflow-hidden rounded-xl bg-card shadow-[shadow:var(--elev-ring)]"
          role="group"
          aria-label={row.title}
          oncontextmenu={(e) => openContextMenu(e, row)}
        >
          <div class="flex items-start gap-2.5 px-[13px] pt-[13px] pb-3">
            <span class="flex size-[26px] shrink-0 items-center justify-center rounded-lg bg-[var(--wash-2)]">
              <SessionStatusGlyph attention={row.attention} live={row.live} />
            </span>
            <span class="flex min-w-0 flex-1 flex-col gap-1">
              <span class="leading-[1.35] font-medium text-pretty">{row.title}</span>
              <span class="flex flex-wrap items-center gap-[7px]">
                <span class="font-mono text-xs tabular-nums text-muted-foreground"
                  >{row.date}</span
                >
                {#if row.startedBy}
                  <span class="text-muted-foreground opacity-40" aria-hidden="true">·</span>
                  <span class="text-muted-foreground">by {row.startedBy}</span>
                {/if}
                {#if row.agent}
                  <span class="text-muted-foreground opacity-40" aria-hidden="true">·</span>
                  {#if row.agentMark}
                    <span class="flex items-center" role="img" aria-label={row.agent} title={row.agent}>
                      <ProviderMark mark={row.agentMark} size={12} />
                    </span>
                  {:else}
                    <span class="font-mono text-xs text-muted-foreground">{row.agent}</span>
                  {/if}
                {/if}
                {#if row.host}
                  <span
                    class="flex min-w-0 items-center gap-1 text-muted-foreground opacity-70"
                  >
                    <HostOperatingSystemIcon
                      os={row.host.os}
                      cloud={row.host.cloud}
                      size={11}
                      class="shrink-0"
                    />
                    <span class="truncate">{row.host.label}</span>
                  </span>
                {/if}
                <PresenceStack people={row.people} size={16} max={3} activeUserId={row.activeUserId} />
              </span>
            </span>
          </div>

          <div
            class="flex gap-2 border-t border-[var(--hairline)] px-[13px] py-2.5"
          >
            {#if row.running && row.stopServerId}
              {@const stopServerId = row.stopServerId}
              <button
                type="button"
                class="h-[38px] flex-1 cursor-pointer rounded-lg border-0 bg-transparent font-medium text-[color-mix(in_oklch,var(--failure)_70%,var(--foreground))] shadow-[0_0_0_.5px_color-mix(in_oklch,var(--failure)_42%,transparent)] active:bg-[color-mix(in_oklch,var(--failure)_10%,transparent)] [-webkit-tap-highlight-color:transparent]"
                onclick={() => onStop(row.sessionId, stopServerId)}
              >
                Stop
              </button>
            {/if}
            {#if row.isReachable}
              <button
                type="button"
                class="h-[38px] flex-1 cursor-pointer rounded-lg border-0 bg-[var(--wash-2)] font-medium text-foreground active:bg-[var(--wash-3)] [-webkit-tap-highlight-color:transparent]"
                onclick={() => onOpen(row.sessionId)}
              >
                Open session
              </button>
            {:else}
              <span class="flex h-[38px] flex-1 items-center text-muted-foreground">
                Runs on another machine
              </span>
            {/if}
            <button
              type="button"
              class="flex size-[38px] shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground shadow-[shadow:var(--elev-ring)] active:bg-[var(--wash-2)] [-webkit-tap-highlight-color:transparent]"
              onclick={() => onUnlink(row.sessionId)}
              aria-label="Unlink session"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 14 14"
                fill="none"
                stroke="currentColor"
                stroke-width="0.875"
                stroke-linecap="round"
                aria-hidden="true"><path d="M3.6 3.6l6.8 6.8M10.4 3.6l-6.8 6.8" /></svg
              >
            </button>
          </div>
        </div>
      {/each}
    {/if}
  </div>
{:else}
<div class="flex flex-col gap-[7px] pt-[26px]">
  <div class="flex items-center gap-2">
    <span class="font-normal text-muted-foreground uppercase">Sessions</span>
    <span class="tabular-nums text-muted-foreground opacity-70">{sessions.length}</span>
    <span class="flex-1" aria-hidden="true"></span>
    {#if onNewSession}
      <button
        type="button"
        class="flex h-[22px] cursor-pointer items-center gap-1.5 rounded-md px-2 font-medium text-muted-foreground hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:bg-[var(--wash-2)] focus-visible:text-foreground focus-visible:outline-none"
        onclick={onNewSession}
      >
        <PlusIcon size={11} aria-hidden="true" />
        New session
      </button>
    {/if}
  </div>

  {#if !rows.length}
    <div class="px-1 py-3.5 text-muted-foreground">
      {#if onNewSession}
        No session has worked on this issue yet. Start one to run an agent against this issue
        with the work linked back here.
      {:else}
        No session has worked on this issue yet. One run on a machine linked to this
        organization is recorded here.
      {/if}
    </div>
  {:else}
    <div class="flex flex-col">
      {#each shown as row (row.sessionId)}
        <div
          class={[
            "group flex h-[34px] items-center gap-[11px] rounded-md px-1",
            row.isReachable &&
              "cursor-pointer transition-colors hover:bg-[var(--wash-1)] focus-visible:bg-[var(--wash-2)] focus-visible:outline-none",
          ]}
          role="button"
          tabindex={row.isReachable ? 0 : -1}
          aria-disabled={!row.isReachable}
          aria-label="Open session {row.title}"
          title={row.isReachable ? undefined : "This session runs on another machine."}
          onclick={() => {
            if (row.isReachable) onOpen(row.sessionId);
          }}
          oncontextmenu={(e) => openContextMenu(e, row)}
          onkeydown={(e) => {
            if (e.target !== e.currentTarget || openContextMenuFromKeyboard(e, row)) return;
            if (!row.isReachable) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onOpen(row.sessionId);
            }
          }}
        >
          <SessionStatusGlyph attention={row.attention} live={row.live} />

          <span class="flex min-w-0 flex-1 items-center gap-2">
            <span class="min-w-0 truncate" title={row.title}>{row.title}</span>
            <PresenceStack people={row.people} size={14} max={3} activeUserId={row.activeUserId} />
          </span>

          <span
            class="flex max-w-[16rem] shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-muted-foreground opacity-70 @max-[40rem]:hidden"
          >
            {#if row.startedBy}<span class="truncate">by {row.startedBy}</span>{/if}
            {#if row.startedBy && (row.agent || row.host)}<span aria-hidden="true">·</span>{/if}
            {#if row.agent}
              {#if row.agentMark}
                <span class="flex items-center" role="img" aria-label={row.agent} title={row.agent}>
                  <ProviderMark mark={row.agentMark} size={12} />
                </span>
              {:else}
                <span class="truncate">{row.agent}</span>
              {/if}
            {/if}
            {#if row.agent && row.host}<span aria-hidden="true">·</span>{/if}
            {#if row.host}
              <HostOperatingSystemIcon
                os={row.host.os}
                cloud={row.host.cloud}
                size={12}
                class="shrink-0"
              />
              <span class="truncate">{row.host.label}</span>
            {/if}
          </span>

          <span
            class="w-[52px] shrink-0 text-right tabular-nums text-muted-foreground opacity-65"
            title={row.dateFull}
          >
            {row.date}
          </span>

          <span class="flex shrink-0 items-center gap-0.5">
            {#if row.running && row.stopServerId}
              {@const stopServerId = row.stopServerId}
              <TooltipUI.Root>
                <TooltipUI.Trigger>
                  {#snippet child({ props })}
                    <button
                      {...props}
                      type="button"
                      class="flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-[var(--wash-2)] hover:text-[color-mix(in_oklch,var(--failure)_72%,var(--foreground))]"
                      onclick={(e) => {
                        e.stopPropagation();
                        onStop(row.sessionId, stopServerId);
                      }}
                      aria-label="Stop session"
                    >
                      <StopIcon size={11} />
                    </button>
                  {/snippet}
                </TooltipUI.Trigger>
                <TooltipUI.Content value="Stop session" />
              </TooltipUI.Root>
            {/if}
            {#if onOpenSplit && row.isReachable}
              {@const openSplit = onOpenSplit}
              <TooltipUI.Root>
                <TooltipUI.Trigger>
                  {#snippet child({ props })}
                    <button
                      {...props}
                      type="button"
                      class="flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100 hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:opacity-100"
                      onclick={(e) => {
                        e.stopPropagation();
                        openSplit(row.sessionId);
                      }}
                      aria-label="Open in split"
                    >
                      <ArrowSquareOutIcon size={12} />
                    </button>
                  {/snippet}
                </TooltipUI.Trigger>
                <TooltipUI.Content value="Open in split" />
              </TooltipUI.Root>
            {/if}
            <TooltipUI.Root>
              <TooltipUI.Trigger>
                {#snippet child({ props })}
                  <button
                    {...props}
                    type="button"
                    class="flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100 hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:opacity-100"
                    onclick={(e) => {
                      e.stopPropagation();
                      onUnlink(row.sessionId);
                    }}
                    aria-label="Unlink session"
                  >
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 14 14"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="0.875"
                      stroke-linecap="round"
                      aria-hidden="true"><path d="M3.6 3.6l6.8 6.8M10.4 3.6l-6.8 6.8" /></svg
                    >
                  </button>
                {/snippet}
              </TooltipUI.Trigger>
              <TooltipUI.Content value="Unlink session" />
            </TooltipUI.Root>
          </span>
        </div>
      {/each}
      {#if rows.length > shown.length}
        <button
          type="button"
          class="flex h-[30px] cursor-pointer items-center self-start rounded-md px-1 text-muted-foreground hover:text-foreground focus-visible:text-foreground focus-visible:outline-none"
          onclick={() => (expanded = true)}
        >
          Show all {rows.length}
        </button>
      {/if}
    </div>
  {/if}
</div>
{/if}

{#if contextMenu && contextMenuRow}
  {@const menu = contextMenu}
  {@const menuRow = contextMenuRow}
  {@const stopServerId = menuRow.running ? menuRow.stopServerId : null}
  <SessionContextMenu
    x={menu.x}
    y={menu.y}
    sessionId={menuRow.sessionId}
    serverId={menuRow.serverId}
    showSplit={!!onOpenSplit && menuRow.isReachable}
    onOpenInSplit={onOpenSplit ? () => onOpenSplit(menuRow.sessionId) : undefined}
    rowActions={{
      onStop: stopServerId ? () => onStop(menuRow.sessionId, stopServerId) : undefined,
    }}
    onClose={() => (contextMenu = null)}
  />
{/if}
