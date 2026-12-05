<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { Work } from "@solus/contracts/types";
  import { getSurfaceContext, getClientShellContext, personHistoryStore, presenceStore, sharesStore } from "../../contexts";
  import { workHistoryKey } from "@solus/client-core/person-history";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import { underStrip } from "../ui/lib/pane-strip";
  import PaneChrome from "../ui/PaneChrome.svelte";
  import { Button } from "../ui/button";
  import PageComposer from "../page-composer/PageComposer.svelte";
  import DocumentModalSkeleton from "../document-modal/DocumentModalSkeleton.svelte";
  import RouteLoadError from "../ui/RouteLoadError.svelte";
  import { hostPolicy } from "@solus/client-core/host-policy";
  import { storedExportExtension, type WorkExportRequest } from "./lib/work-export";
  import { holdWorkForPane, unavailableMessage, type WorkPaneHold } from "./lib/work-draft.svelte";
  import { exportFileName } from "../pickers/lib/export-file-name";
  import type { FilePayload } from "./lib/work-export";
  import { toasts } from "../../lib/toasts";
  import { recentCommentAuthors, type MentionScope } from "../mentions/lib/mentions";
  import { provideMentionScope } from "../mentions/lib/mention-scope.svelte";
  import { setWorkPaneContext } from "./lib/work-pane-context";
  import type { WorkLiveDoc } from "../../contexts/works/work-live-doc.svelte";
  import { liveCaretUser, type LiveEditorBinding } from "../editor/lib/live-editor";
  import { checkoutGit, checkoutPlace, runHost } from "../../contexts/workspace/run-location";

  let { params, paneId, onAttachFile, onScreenshot }: RouteSurfaceProps<"work"> = $props();

  const session = getSurfaceContext();
  const pane = paneActions(() => paneId);
  const isUnderStrip = underStrip();
  const shell = getClientShellContext();

  const workMetadata = $derived(session.worksStore.get(params.workId));
  const workServerId = $derived(session.worksStore.hostFor(params.workId) ?? params.serverId ?? null);
  const sess = $derived(session.activeSession);

  let hold = $state.raw<WorkPaneHold | null>(null);
  $effect(() => {
    const key = workHistoryKey(params.workId);
    untrack(() => personHistoryStore.record(key));
  });
  $effect(() => {
    const workId = params.workId;
    return () => presenceStore.stopEditing(untrack(() => workServerId), workId);
  });
  $effect(() => {
    const workId = params.workId;
    const serverIdHint = params.serverId;
    return untrack(() => {
      const next = holdWorkForPane(session.worksStore, workId, serverIdHint, signalLiveUpdate);
      hold = next;
      return () => next.close();
    });
  });
  const openWork = $derived(hold?.work ?? null);
  const draft = $derived(hold?.draft ?? null);
  const work = $derived(draft?.loaded ? (workMetadata ?? session.worksStore.savedWork(params.workId) ?? null) : null);

  const isLive = $derived(work?.type === "doc");
  let live = $state.raw<WorkLiveDoc | null>(null);
  let hasLiveFailed = $state(false);
  $effect(() => {
    const serverId = workServerId;
    const workId = params.workId;
    if (!serverId || !isLive) return;
    return untrack(() => {
      const lease = session.worksStore.live.acquire(serverId, workId, () => presenceStore.noteEditing(serverId, workId));
      let isHeld = true;
      lease.live.then(
        (doc) => { if (isHeld) live = doc; },
        (error) => {
          console.warn("[works] live editing unavailable", error);
          if (isHeld) hasLiveFailed = true;
        },
      );
      return () => {
        isHeld = false;
        lease.release();
        live = null;
        hasLiveFailed = false;
      };
    });
  });
  const liveActive = $derived(!!live && live.connection !== "unsupported");
  const liveReady = $derived(!isLive || hasLiveFailed || (!!live && (!liveActive || live.ready)));
  const liveBinding = $derived<LiveEditorBinding | null>(
    live && liveActive ? { live, user: liveCaretUser(workServerId ? sharesStore.identities.get(workServerId)?.user ?? null : null) } : null,
  );

  const callerRole = $derived(workServerId ? sharesStore.listFor(workServerId, { kind: "work", id: params.workId })?.callerRole ?? null : null);
  const viewerReadOnly = $derived(callerRole === "viewer" || callerRole === "commenter");
  const canDelete = $derived(shell.canOpenResource("workspace") && (callerRole === null || callerRole === "owner"));
  $effect(() => {
    const serverId = workServerId;
    const workId = params.workId;
    if (serverId) untrack(() => { void sharesStore.load(serverId, { kind: "work", id: workId }); });
  });

  const mentionScope = $derived.by((): MentionScope | null => {
    const meta = work ?? workMetadata;
    if (!workServerId || !meta) return null;
    return {
      serverId: workServerId,
      organizationId: meta.organizationId,
      resource: { kind: "work", id: params.workId },
      title: meta.title,
      recentUserIds: recentCommentAuthors(session.worksStore.annotationComments(params.workId)),
    };
  });
  provideMentionScope(() => mentionScope);

  let discardingShell = false;
  async function saveCopy(updates: Partial<Pick<Work, "title" | "preview" | "content">>) {
    if (discardingShell || !draft) return;
    if (liveActive && updates.content !== undefined) return;
    if (openWork?.status === "unavailable") throw new Error(unavailableMessage(openWork.unavailableReason));
    const workId = params.workId;
    if (updates.content !== undefined) presenceStore.noteEditing(workServerId, workId);
    await draft.save(updates, (write, base) => session.worksStore.save(workId, write, base));
  }

  async function reloadSavedCopy() {
    draft?.discard();
    discardingShell = true;
    renderKey++;
    try { await tick(); } finally { discardingShell = false; }
  }

  let renderKey = $state(0);
  let justUpdated = $state(false);
  let exportDraft = $state<{ fileName: string; payload: FilePayload | null } | null>(null);
  let justUpdatedTimer: ReturnType<typeof setTimeout> | null = null;

  function signalLiveUpdate() {
    if (liveActive) return;
    if (justUpdatedTimer) clearTimeout(justUpdatedTimer);
    justUpdated = true;
    justUpdatedTimer = setTimeout(() => {
      justUpdated = false;
    }, 1900);
  }

  $effect(() => () => {
    if (justUpdatedTimer) clearTimeout(justUpdatedTimer);
  });

  const exportStartPath = $derived(
    checkoutGit(sess?.run)?.worktreePath ?? checkoutGit(sess?.run)?.repoRoot ?? checkoutPlace(sess?.run)?.path ?? "",
  );
  const hostIsRemote = $derived(!exportStartPath || (!!sess && !hostPolicy.isClientMachine(runHost(sess.run))));

  function openWorkspacePage() {
    pane.close();
    session.openFolio();
  }

  function handleClose() {
    session.closeWork(paneId);
  }

  const canOpenWorkspace = $derived(shell.canOpenResource("workspace"));
  const canMaximizePane = $derived(shell.hasCompanionPanes && workMetadata?.type !== "artifact");
  const canStartSession = $derived(!!session.workspace && shell.canOpenResource("chat"));

  function handleRename(newTitle: string) {
    void saveCopy({ title: newTitle }).catch((error) => toasts.error(error.message));
  }

  setWorkPaneContext({
    contentVersion: async () => {
      if (liveActive) await openWork?.refresh();
      return draft?.baseContentVersion ?? 0;
    },
    isDirty: () => !!draft?.dirty,
    canEdit: () => !viewerReadOnly,
    restoreRevision: async (revisionId) => {
      if (!draft) return;
      if (liveActive) await openWork?.refresh();
      await session.worksStore.restoreRevision(params.workId, revisionId, draft.baseContentVersion);
      await reloadSavedCopy();
    },
  });

  function handleDelete() {
    const target = session.worksStore.get(params.workId);
    if (!target) return;
    handleClose();
    session.requestWorkDelete(target);
  }

  async function handleDuplicate() {
    const duplicated = await session.worksStore.duplicate(params.workId);
    session.openWork(duplicated.id);
    requestInputFocus();
  }

  function handleExport(request: WorkExportRequest) {
    if (!work || !exportStartPath) return;
    exportDraft = "payload" in request
      ? request
      : { fileName: exportFileName(work.title, storedExportExtension(work.type)), payload: null };
  }

  async function exportStoredTo(path: string) {
    const result = await session.worksStore.exportToPath(params.workId, path);
    toasts.success("Exported", { description: result.path });
  }
</script>

{#snippet liveBadge()}
  <div class="work-live-badge" role="status" aria-label="Work updated live">
    <span class="work-live-badge__dot"></span>
    Updated live
  </div>
{/snippet}

{#snippet savedCopyStatus(message: string, action: { label: string; testId: string; run: () => void } | null)}
  <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-(--solus-accent-border) bg-(--solus-accent-light) px-4 py-2 text-workspace-chrome" role="status">
    <span class="min-w-0">{message}</span>
    {#if action}
      <Button
        variant="outline"
        size="xs"
        class="shrink-0 pointer-coarse:min-h-11"
        data-testid={action.testId}
        disabled={openWork?.refreshing}
        onclick={action.run}
      >
        {action.label}
      </Button>
    {/if}
  </div>
{/snippet}

{#if work && draft}
  <div
    class="flex h-full flex-col min-h-0 work-live-host {!canOpenWorkspace || isUnderStrip()
      ? ''
      : canMaximizePane
        ? 'pointer-fine:[--solus-pane-chrome-inset:4.875rem]'
        : shell.hasCompanionPanes
          ? 'pointer-fine:[--solus-pane-chrome-inset:4.625rem]'
          : 'pointer-fine:[--solus-pane-chrome-inset:3rem]'}"
    class:work-live-pulse={justUpdated}
  >
    {#if openWork?.status === "unavailable"}
      {@render savedCopyStatus(unavailableMessage(openWork.unavailableReason), { label: "Check again", testId: "work-check-again", run: () => openWork?.retry() })}
    {:else if draft.conflict}
      {@render savedCopyStatus("This work changed since you started editing. Your edits are not saved.", { label: "Discard edits and reload", testId: "work-refresh", run: () => void reloadSavedCopy() })}
    {:else if openWork?.reconnecting}
      {@render savedCopyStatus("Reconnecting to this work's host. Your edits are kept.", null)}
    {:else if openWork?.error}
      {@render savedCopyStatus("Could not refresh this work. You are viewing the last saved copy.", { label: openWork.refreshing ? "Retrying…" : "Retry", testId: "work-retry-refresh", run: () => openWork?.retry() })}
    {/if}
    {#if justUpdated}
      {@render liveBadge()}
    {/if}
    {#key `${work.id}-${renderKey}-${liveBinding ? "live" : "saved"}-${liveReady}`}
      <div class="flex-1 min-h-0">
        {#if work.type === "artifact"}
          {#await import("../artifact/ArtifactShell.svelte")}
            <DocumentModalSkeleton title={work.title} />
          {:then artifactModule}
            {@const ArtifactShell = artifactModule.default}
            <ArtifactShell
              content={draft.content}
              title={work.title}
              workId={work.id}
              onClose={handleClose}
              onOpenWorkspace={canOpenWorkspace ? openWorkspacePage : undefined}
              onRename={viewerReadOnly ? undefined : handleRename}
              onDelete={canDelete ? handleDelete : undefined}
              onDuplicate={canOpenWorkspace ? handleDuplicate : undefined}
              onExport={exportStartPath ? handleExport : undefined}
              {hostIsRemote}
            />
          {:catch error}
            <RouteLoadError
              {error}
              compact
              onRetry={() => (renderKey += 1)}
            />
          {/await}
        {:else if !liveReady}
          <DocumentModalSkeleton title={work.title} />
        {:else}
          {#await import("../document-modal/DocumentModal.svelte")}
            <DocumentModalSkeleton title={work.title} />
          {:then documentModule}
            {@const DocumentModal = documentModule.default}
            <DocumentModal
              document={{ title: work.title, content: draft.content }}
              workId={work?.id}
              onSave={async (c) => {
                await saveCopy({ content: c });
              }}
              onDirtyChange={(d) => draft?.setDirty(d)}
              onClose={handleClose}
              onOpenWorkspace={canOpenWorkspace ? openWorkspacePage : undefined}
              minimizeOutline={!pane.isLeading}
              onRename={viewerReadOnly ? undefined : handleRename}
              onDelete={canDelete ? handleDelete : undefined}
              onDuplicate={canOpenWorkspace ? handleDuplicate : undefined}
              onExport={exportStartPath ? handleExport : undefined}
              {hostIsRemote}
              live={liveBinding}
            />
          {:catch error}
            <RouteLoadError
              {error}
              compact
              onRetry={() => (renderKey += 1)}
            />
          {/await}
        {/if}
      </div>
    {/key}
    {#if canStartSession}
      <PageComposer
        {paneId}
        aim={{ freshTask: true, workId: work.id }}
        cwd={work.cwd}
        destinationFixed={!!work.cwd && work.cwd !== "~"}
        {onAttachFile}
        {onScreenshot}
        label={work.type === "artifact" ? "Work with this artifact" : "Work with this document"}
      />
    {/if}
    {#if canOpenWorkspace}
      <PaneChrome
        onClose={handleClose}
        onToggleMaximize={canMaximizePane ? pane.toggleMaximize : null}
        maximized={pane.maximized}
        closeLabel={work.type === "artifact" ? "Close artifact" : "Close document"}
        closeTestId={work.type === "doc" || work.type === "slides" ? "document-modal-close" : undefined}
        raised="pill"
      />
    {/if}
  </div>
{:else if openWork?.status === "unavailable"}
  <RouteLoadError error={new Error(unavailableMessage(openWork.unavailableReason))} compact onRetry={() => openWork?.retry()} />
{:else if openWork?.status === "error"}
  <RouteLoadError
    error={new Error(openWork.error ?? "This work could not be loaded from its host.")}
    compact
    onRetry={() => openWork?.retry()}
  />
{:else}
  <DocumentModalSkeleton title={workMetadata?.title} />
{/if}

{#if !work && canOpenWorkspace}
  <PaneChrome
    onClose={handleClose}
    onToggleMaximize={canMaximizePane ? pane.toggleMaximize : null}
    maximized={pane.maximized}
    closeLabel="Close loading work"
    raised="pill"
  />
{/if}

{#if exportDraft && exportStartPath && sess}
  {#await import("../pickers/SaveFilePicker.svelte") then { default: SaveFilePicker }}
    <SaveFilePicker
      open
      onClose={() => {
        exportDraft = null;
        requestInputFocus();
      }}
      api={serverConnections.apiFor(runHost(sess.run))}
      serverId={runHost(sess.run)}
      ctx={session.ctxForDirectory(exportStartPath)}
      initialPath={exportStartPath}
      fileName={exportDraft.fileName}
      content={exportDraft.payload?.contents}
      encoding={exportDraft.payload?.encoding}
      onPick={exportDraft.payload ? undefined : exportStoredTo}
      title={exportDraft.payload ? undefined : "Export"}
    />
  {/await}
{/if}

<style>
  .work-live-host {
    position: relative;
  }
  .work-live-pulse::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 10;
    pointer-events: none;
    box-shadow: inset 0 0 0 0.125rem var(--solus-accent);
    opacity: 0;
    animation: work-live-glow 1100ms var(--ease-premium);
  }
  @keyframes work-live-glow {
    0% {
      opacity: 0;
    }
    16% {
      opacity: 0.85;
    }
    100% {
      opacity: 0;
    }
  }

  .work-live-badge {
    position: absolute;
    top: 0.75rem;
    right: 0.75rem;
    z-index: 30;
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.25rem 0.625rem;
    border-radius: 9999px;
    background: var(--solus-accent);
    color: var(--solus-on-accent, #fff);
    font-size: var(--text-xs);
    font-weight: 500;
    pointer-events: none;
    box-shadow: 0 0.25rem 0.75rem rgba(0, 0, 0, 0.18);
    animation: work-live-badge 1900ms var(--ease-premium) forwards;
  }
  @keyframes work-live-badge {
    0% {
      opacity: 0;
      transform: translateY(-0.375rem) scale(0.96);
    }
    10% {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    82% {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    100% {
      opacity: 0;
      transform: translateY(-0.25rem) scale(0.98);
    }
  }
  .work-live-badge__dot {
    width: 0.375rem;
    height: 0.375rem;
    border-radius: 9999px;
    background: currentColor;
    animation: work-live-dot 1s ease-in-out infinite;
  }
  @keyframes work-live-dot {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.4;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .work-live-pulse::after {
      animation-duration: 1ms;
    }
    .work-live-badge {
      animation: work-live-badge-static 1900ms steps(1, end) forwards;
    }
    .work-live-badge__dot {
      animation: none;
    }
  }
  @keyframes work-live-badge-static {
    0%,
    82% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
</style>
