<script lang="ts">
  import { browserCaptureAttachAction, browserCaptureSession } from "./lib/capture-attachment";
  import {
    Bot,
    GitBranch,
    LoaderCircle,
    MonitorX,
    Plus,
    TriangleAlert,
    Unplug,
    X,
  } from "@lucide/svelte";
  import type {
    BrowserAgentUse,
    BrowserAppearance,
    BrowserDiscoveredTarget,
    BrowserEvidenceOptions,
    BrowserEvidenceTarget,
    BrowserTarget,
    BrowserViewportRequest,
  } from "@solus/contracts/browser-types";
  import {
    BROWSER_DEFAULT_PROFILE_ID,
    browserProfileName,
  } from "@solus/contracts/browser-types";
  import { localApi } from "@solus/client-core/local-api";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getWorkspaceContext } from "../../contexts";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { toasts } from "../../lib/toasts";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import { underStrip } from "../ui/lib/pane-strip";
  import PaneChrome from "../ui/PaneChrome.svelte";
  import * as TooltipUI from "../ui/tooltip";
  import BrowserAnnotationBar from "./BrowserAnnotationBar.svelte";
  import BrowserCloseConfirm from "./BrowserCloseConfirm.svelte";
  import BrowserCommentPopup from "./BrowserCommentPopup.svelte";
  import BrowserCookiePrompt from "./BrowserCookiePrompt.svelte";
  import BrowserCaptureButton from "./BrowserCaptureButton.svelte";
  import BrowserRecordControl from "./BrowserRecordControl.svelte";
  import BrowserProfileChip from "./BrowserProfileChip.svelte";
  import { attachableTasks } from "./lib/evidence-menu";
  import { openRequestFor, projectRootOf } from "./lib/profiles";
  import {
    createAnnotationAttachment,
    mergeAnnotationAttachment,
  } from "./lib/annotation-attachment";
  import { commentAnchorPosition } from "./lib/comment-anchor";
  import {
    failureLabel,
    groupPagesByBranch,
    pageLabel,
    pageStatus,
    routeLabel,
  } from "./lib/page-strip";
  import {
    shouldUseNativeBrowser,
    supportsNativeBrowser,
  } from "./lib/browser-guest";
  import { nativeSurfaces } from "./lib/native-surface-coordinator.svelte";
  import BrowserStage from "./BrowserStage.svelte";
  import { fillSize, type StageSize } from "./lib/stage-math";
  import BrowserToolbar from "./BrowserToolbar.svelte";
  import BrowserTargetPicker from "./BrowserTargetPicker.svelte";
  import { checkoutGit } from "../../contexts/workspace/run-location";


  let { params, paneId, surfaceVisible = true }: RouteSurfaceProps<"browser"> =
    $props();

  const session = getWorkspaceContext();
  const actions = paneActions(() => paneId);
  const isUnderStrip = underStrip();
  const serverId = $derived(params.serverId ?? session.fallbackServerId);

  const activeKey = $derived(
    params.browserPageId
      ? browserStore.keyOf(serverId, params.browserPageId)
      : browserStore.activeKey,
  );
  const entry = $derived(activeKey ? browserStore.pages.get(activeKey) : null);
  const statedViewport = $derived(
    browserStore.requestedViewport(activeKey) ?? entry?.page.viewport,
  );
  const pages = $derived(browserStore.entries);
  const pageGroups = $derived(groupPagesByBranch(pages));
  const targets = $derived(browserStore.targetsFor(serverId));

  const projectRoot = $derived(
    entry ? projectRootOf(entry.page) : checkoutGit(session.activeRun)?.repoRoot,
  );
  const profileHostId = $derived(entry?.serverId ?? serverId);
  const profileSet = $derived(
    browserStore.profilesFor(profileHostId, projectRoot),
  );
  let nextProfileId = $state<string | null>(null);
  const nextPageProfileId = $derived(
    nextProfileId ?? profileSet?.defaultProfileId ?? BROWSER_DEFAULT_PROFILE_ID,
  );

  let paneElement = $state<HTMLDivElement | null>(null);
  const offersCookiePrompt = $derived(
    !session.settings.browserCookiePromptDismissed &&
      !browserStore.cookiePromptDeferred,
  );

  function closeCookiePrompt(remember: boolean) {
    browserStore.cookiePromptDeferred = true;
    if (remember) session.settings.setLayout("browserCookiePromptDismissed", true);
    paneElement
      ?.querySelector<HTMLInputElement>('input[aria-label="Browser address"]')
      ?.focus();
  }

  $effect(() => {
    void browserStore
      .loadProfiles(profileHostId, projectRoot)
      .catch(failed("Couldn't load the browser profiles"));
  });

  let stageScale = $state(0);
  let stageSize = $state<StageSize | null>(null);

  function failed(action: string): (error: Error) => void {
    return (error) => void toasts.error(action, { description: error.message });
  }

  $effect(() => {
    const host = serverId;
    void browserStore.loadPages(host).catch(failed("Couldn't load browser pages"));
    void browserStore
      .loadTargets(host)
      .catch(failed("Couldn't scan for dev servers"));
  });

  $effect(() => {
    if (!surfaceVisible) return;
    const canHostNatively = supportsNativeBrowser();
    const localServerId = serverConnections.localServerId();
    for (const candidate of pages) {
      if (
        shouldUseNativeBrowser(
          canHostNatively,
          candidate.serverId,
          localServerId,
          candidate.page,
          browserStore.devicePersonKey,
        )
      ) {
        nativeSurfaces.mount(
          browserStore.keyOf(
            candidate.serverId,
            candidate.page.browserPageId,
          ),
        );
      }
    }
  });

  let choosingTarget = $state(false);
  let isOpeningTarget = $state(false);
  let hadPageBeforeOpen = $state(false);
  const showsPageStrip = $derived(
    pages.length > 0 && (!isOpeningTarget || hadPageBeforeOpen),
  );
  let openingPageKey = $state<string | null>(null);
  let openingUrl = $state<string | null>(null);

  function finishOpeningTarget(dismissPicker = true) {
    openingPageKey = null;
    openingUrl = null;
    isOpeningTarget = false;
    if (dismissPicker) choosingTarget = false;
  }

  $effect(() => {
    const key = openingPageKey;
    if (!isOpeningTarget || !key) return;
    const openingEntry = browserStore.pages.get(key);
    if (!openingEntry) return;

    const usesNativeSurface = shouldUseNativeBrowser(
      supportsNativeBrowser(),
      openingEntry.serverId,
      serverConnections.localServerId(),
      openingEntry.page,
      browserStore.devicePersonKey,
    );
    if (!usesNativeSurface) {
      finishOpeningTarget();
      return;
    }

    nativeSurfaces.mount(key);
    const surfacePhase = nativeSurfaces.phaseOf(key);
    if (
      surfacePhase === "ready" ||
      surfacePhase === "parked" ||
      surfacePhase === "presented" ||
      surfacePhase === "failed" ||
      (openingEntry.page.problem &&
        openingEntry.page.problem.kind !== "no-surface")
    ) {
      finishOpeningTarget();
    }
  });

  const canInspect = $derived(
    !!entry &&
      shouldUseNativeBrowser(
        supportsNativeBrowser(),
        entry.serverId,
        serverConnections.localServerId(),
        entry.page,
        browserStore.devicePersonKey,
      ),
  );

  function openExternally() {
    if (!entry) return;
    void localApi.openExternal(entry.page.url);
  }

  function openBrowser(target: BrowserTarget) {
    if (isOpeningTarget) return;
    hadPageBeforeOpen = Boolean(entry);
    isOpeningTarget = true;
    openingUrl = target.kind === "url" ? target.url : null;
    void browserStore
      .open(serverId, openRequestFor(target, projectRoot, nextProfileId))
      .then((key) => {
        openingPageKey = key;
      })
      .catch((error: Error) => {
        failed("Couldn't open that browser")(error);
        finishOpeningTarget(false);
      });
  }

  function openTarget(discovered: BrowserDiscoveredTarget) {
    const target: BrowserTarget = { kind: "url", url: discovered.url };
    if (discovered.worktreePath) target.worktreePath = discovered.worktreePath;
    if (discovered.branch) target.branch = discovered.branch;
    if (discovered.projectRoot) target.projectRoot = discovered.projectRoot;
    openBrowser(target);
  }

  function refuseAddress(problem: string) {
    void toasts.error("Couldn't open that address", { description: problem });
  }

  function openUrl(url: string) {
    const target: BrowserTarget = { kind: "url", url };
    if (projectRoot) target.projectRoot = projectRoot;
    openBrowser(target);
  }

  function setViewport(request: BrowserViewportRequest) {
    if (!activeKey) return;
    if (request.mode === "fill" && stageSize && stageSize.width > 0 && stageSize.height > 0) {
      request = { mode: "fill", ...fillSize(stageSize.width, stageSize.height) };
    }
    browserStore.commitViewport(
      activeKey,
      request,
      failed("Couldn't resize the browser"),
    );
  }

  function setAppearance(appearance: BrowserAppearance) {
    if (!activeKey) return;
    void browserStore
      .setAppearance(activeKey, appearance)
      .catch(failed("Couldn't change the browser appearance"));
  }

  let evidenceOptions = $state<BrowserEvidenceOptions | null>(null);
  const pageWorktree = $derived(
    entry?.page.target.kind === "url" ? entry.page.target.worktreePath : undefined,
  );
  const evidenceTasks = $derived(attachableTasks(session.issuesStore.tasks));
  let capturing = $state(false);
  let captureCount = $state(0);

  function loadEvidenceOptions() {
    if (!activeKey) return;
    void browserStore
      .evidenceOptions(activeKey)
      .then((options) => (evidenceOptions = options))
      .catch(failed("Couldn't work out where this capture could go"));
  }

  function openEvidenceTarget(target: BrowserEvidenceTarget) {
    if (target.kind === "task") {
      session.goToTask(target.issueId, "click");
      return;
    }
    void session
      .prReview.openPullRequest({ number: target.number }, {
        ctx: session.ctxForDirectory(target.cwd),
      })
      .catch(failed("Couldn't open that pull request"));
  }

  function captureEvidence(target: BrowserEvidenceTarget | undefined) {
    if (!activeKey || !entry) return;
    const { serverId } = entry;
    const sessionId = browserCaptureSession(session, serverId);
    capturing = true;
    void browserStore
      .captureEvidence(activeKey, target, undefined, sessionId)
      .then((evidence) => {
        captureCount += 1;
        toasts.success(
          target ? `Captured — filed on ${evidence.attachedTo}` : "Captured",
          {
            description: evidence.viewport,
            actions: [
              browserCaptureAttachAction(session, serverId, evidence),
              target && {
                label: target.kind === "pr" ? "View PR" : "View issue",
                onAction: () => openEvidenceTarget(target),
              },
            ].filter((action) => action !== undefined),
          },
        );
      })
      .catch(failed("Couldn't capture this page"))
      .finally(() => (capturing = false));
  }

  let annotating = $state(false);
  const annotationState = $derived(browserStore.annotationsFor(activeKey));
  const markCount = $derived(annotationState?.annotations.length ?? 0);

  let commentingMarkId = $state<string | null>(null);
  const seenMarkIds = new Set<string>();
  let commentsSeeded = false;
  let commentPageKey: string | null = null;

  const commentingMark = $derived(
    annotationState?.annotations.find((mark) => mark.id === commentingMarkId) ??
      null,
  );
  const commentingNumber = $derived.by(() => {
    const marks = annotationState?.annotations ?? [];
    const at = marks.findIndex((mark) => mark.id === commentingMarkId);
    if (at === -1) return 0;
    return marks[at]?.number ?? at + 1;
  });
  const commentingContext = $derived.by(() => {
    const element = commentingMark?.element;
    const selected = commentingMark?.elements;
    if (!element) {
      if (!selected?.length) return undefined;
      return selected.length === 1
        ? "1 selected element"
        : `${selected.length} selected elements`;
    }
    if (element.identifier) return `${element.role}#${element.identifier}`;
    return element.label ? `${element.role} · ${element.label}` : element.role;
  });

  $effect(() => {
    if (commentPageKey !== activeKey) {
      commentPageKey = activeKey;
      commentingMarkId = null;
      commentsSeeded = false;
      seenMarkIds.clear();
    }
    const marks = annotationState?.annotations ?? [];
    const ids = new Set(marks.map((mark) => mark.id));
    for (const id of seenMarkIds) if (!ids.has(id)) seenMarkIds.delete(id);
    if (commentingMarkId && !ids.has(commentingMarkId)) commentingMarkId = null;
    if (!commentsSeeded) {
      commentsSeeded = true;
      for (const mark of marks) seenMarkIds.add(mark.id);
      return;
    }
    const fresh = marks.filter((mark) => !seenMarkIds.has(mark.id));
    for (const mark of marks) seenMarkIds.add(mark.id);
    if (fresh.length) {
      const nextMarkId = fresh[fresh.length - 1]!.id;
      if (commentingMarkId && commentingMarkId !== nextMarkId) {
        void removePageMark(commentingMarkId);
      }
      commentingMarkId = nextMarkId;
    }
  });

  $effect(() => {
    if (entry?.page.annotationTool) annotating = true;
  });

  function leaveAnnotationMode(key: string): Promise<void> {
    commentingMarkId = null;
    return browserStore.setAnnotationTool(key, null);
  }

  function toggleAnnotating() {
    if (!activeKey) return;
    annotating = !annotating;
    if (annotating) {
      void browserStore
        .setAnnotationTool(activeKey, "pick")
        .catch(failed("Couldn't start annotating"));
      return;
    }
    void leaveAnnotationMode(activeKey).catch(
      failed("Couldn't close the annotation tools"),
    );
  }

  $effect(() => {
    if (surfaceVisible || !annotating || !activeKey) return;
    const key = activeKey;
    annotating = false;
    void leaveAnnotationMode(key).catch(() => {});
  });

  $effect(() => {
    const key = activeKey;
    if (!annotating || !key || !entry?.page.annotationTool) return;
    const timer = setInterval(() => {
      void browserStore.refreshAnnotations(key).catch(() => {});
    }, 500);
    return () => clearInterval(timer);
  });

  async function syncAnnotationAttachment(): Promise<void> {
    const key = activeKey;
    const current = entry;
    if (!key || !current) return;
    await browserStore.refreshAnnotations(key);
    const state = browserStore.annotationsFor(key);
    if (!state) return;
    const attachment = createAnnotationAttachment({
      page: current.page,
      state,
      serverId: current.serverId,
    });
    if (!attachment) return;
    const input = session.leadingInput;
    const existing = input.attachments.findIndex(
      (candidate) => candidate.id === attachment.id,
    );
    if (existing === -1) input.attachments.push(attachment);
    else {
      input.attachments.splice(
        existing,
        1,
        mergeAnnotationAttachment(input.attachments[existing]!, attachment),
      );
    }
  }

  async function commitComment(comment: string) {
    const markId = commentingMarkId;
    commentingMarkId = null;
    if (!activeKey || !markId) return;
    try {
      const note = comment.trim();
      if (!note) {
        await removePageMark(markId);
        return;
      }
      await browserStore.annotate(activeKey, {
        kind: "note",
        annotationId: markId,
        note,
      });
      await syncAnnotationAttachment();
      await removePageMark(markId);
    } catch (error) {
      toasts.error("Couldn't save that comment", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function removePageMark(markId: string): Promise<void> {
    if (!activeKey) return;
    await browserStore.annotate(activeKey, {
      kind: "remove",
      annotationId: markId,
    });
  }

  function skipComment() {
    const markId = commentingMarkId;
    commentingMarkId = null;
    if (markId) void removePageMark(markId).catch(() => {});
  }

  function clearAnnotations() {
    if (!activeKey) return;
    void browserStore
      .annotate(activeKey, { kind: "clear" })
      .catch(failed("Couldn't clear the marks"));
  }

  function openDevTools() {
    if (!activeKey) return;
    void browserStore
      .openDevTools(activeKey)
      .catch(failed("Couldn't open DevTools"));
  }

  function clearProfile() {
    if (!entry) return;
    void browserStore
      .clearProfile(entry.serverId, projectRootOf(entry.page), entry.page.profileId)
      .catch(failed("Couldn't clear the browser profile"));
  }

  function openAsProfile(profileId: string) {
    const current = entry;
    if (!current) return;
    void browserStore
      .open(current.serverId, { target: current.page.target, profileId })
      .then((key) => {
        const opened = browserStore.pages.get(key);
        if (opened) activatePage(opened);
      })
      .catch(failed("Couldn't open that browser page"));
  }

  let closeRequest = $state<{
    key: string;
    label: string;
    use: BrowserAgentUse;
  } | null>(null);

  function requestClose(key: string, label: string, force = false) {
    void browserStore
      .close(key, { force })
      .then((result) => {
        closeRequest = result.closed ? null : { key, label, use: result.agentUse };
      })
      .catch(failed("Couldn't close that browser page"));
  }

  let stripElement = $state<HTMLDivElement | null>(null);

  $effect(() => {
    const key = activeKey;
    const strip = stripElement;
    void pages.length;
    if (!key || !strip) return;
    const chip = strip.querySelector(`[data-page-key="${CSS.escape(key)}"]`);
    chip?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  function activatePage(candidate: (typeof pages)[number]) {
    if (annotating && activeKey) {
      const previousKey = activeKey;
      annotating = false;
      void leaveAnnotationMode(previousKey).catch(() => {});
    }
    const key = browserStore.keyOf(
      candidate.serverId,
      candidate.page.browserPageId,
    );
    browserStore.activeKey = key;
    session.router.navigate(
      {
        name: "browser",
        params: {
          browserPageId: candidate.page.browserPageId,
          serverId: candidate.serverId,
        },
      },
      { replace: true },
    );
  }
</script>

<div
  bind:this={paneElement}
  class="relative flex h-full min-h-0 min-w-0 flex-col bg-(--solus-container-bg) {actions.isLeading ||
  isUnderStrip()
    ? ''
    : 'border-l border-(--solus-container-border)'}"
  onfocusin={() => session.router.focusPane(paneId)}
>
  {#if showsPageStrip || !isUnderStrip()}
  <div
    class="workspace-titlebar flex h-(--solus-chrome-row-h,2.5rem) shrink-0 items-center gap-1.5 pr-[max(0.625rem,var(--solus-pane-chrome-inset,6.25rem))] pl-[max(0.625rem,var(--solus-chrome-lead-inset,0px))] pointer-coarse:pr-[max(0.625rem,var(--solus-pane-chrome-inset,9.625rem))]"
  >
    {#if showsPageStrip}
      <div
        bind:this={stripElement}
        class="no-scrollbar no-drag flex min-w-0 flex-1 items-center gap-2 overflow-x-auto"
      >
        {#each pageGroups as group (group.key)}
          {@const holdsActive = group.entries.some(
            (candidate) =>
              browserStore.keyOf(
                candidate.serverId,
                candidate.page.browserPageId,
              ) === activeKey,
          )}
          <div
            class="no-drag flex shrink-0 items-center gap-0.5 rounded-full py-0.5 pr-0.5 pl-2.5 {holdsActive
              ? 'bg-[var(--wash-1)] shadow-[shadow:0_0_0_0.5px_var(--hairline)]'
              : ''}"
          >
            <GitBranch
              class="size-3 shrink-0 text-(--solus-text-tertiary)"
              aria-hidden="true"
            />
            <span
              class="text-workspace-chrome mr-1 ml-1.5 max-w-32 shrink-0 truncate text-(--solus-text-tertiary)"
              title={group.label}
            >
              {group.label}
            </span>
            {#each group.entries as candidate (browserStore.keyOf(candidate.serverId, candidate.page.browserPageId))}
              {@const key = browserStore.keyOf(
                candidate.serverId,
                candidate.page.browserPageId,
              )}
              {@const status = pageStatus(candidate.page)}
              <div
                data-page-key={key}
                class="group/page flex min-w-0 shrink-0 items-center gap-1.5 overflow-hidden rounded-full py-1 pr-1 pl-2.5 transition-colors {key ===
                activeKey
                  ? 'bg-[var(--card)] shadow-[shadow:0_0_0_0.5px_var(--hairline-strong)]'
                  : 'hover:bg-[var(--wash-2)]'}"
              >
                {#if status}
                  {@const label =
                    status === "loading"
                      ? "Loading"
                      : failureLabel(status, candidate.page.problem?.message)}
                  <TooltipUI.Root>
                    <TooltipUI.Trigger>
                      {#snippet child({ props })}
                        <span
                          {...props}
                          class="flex shrink-0 {status === 'loading'
                            ? 'text-(--solus-text-tertiary)'
                            : 'text-[var(--failure)]'}"
                          role="img"
                          aria-label={label}
                        >
                          {#if status === "loading"}
                            <LoaderCircle
                              class="size-3 animate-spin motion-reduce:animate-none"
                            />
                          {:else if status === "unreachable"}
                            <Unplug class="size-3" />
                          {:else if status === "crashed"}
                            <MonitorX class="size-3" />
                          {:else}
                            <TriangleAlert class="size-3" />
                          {/if}
                        </span>
                      {/snippet}
                    </TooltipUI.Trigger>
                    <TooltipUI.Content side="bottom" value={label} />
                  </TooltipUI.Root>
                {/if}
                {#if candidate.page.agentUse}
                  <TooltipUI.Root>
                    <TooltipUI.Trigger>
                      {#snippet child({ props })}
                        <span
                          {...props}
                          class="flex shrink-0 text-[var(--warning)]"
                          role="img"
                          aria-label="An agent is using this page"
                        >
                          <Bot class="size-3" />
                        </span>
                      {/snippet}
                    </TooltipUI.Trigger>
                    <TooltipUI.Content
                      side="bottom"
                      value="An agent is using this page"
                    />
                  </TooltipUI.Root>
                {/if}
                <button
                  type="button"
                  class="text-workspace-chrome min-w-0 max-w-40 truncate font-medium {status &&
                  status !== 'loading'
                    ? 'text-[color:color-mix(in_oklch,var(--failure)_72%,var(--foreground))]'
                    : key === activeKey
                      ? 'text-(--solus-text-primary)'
                      : 'text-(--solus-text-secondary)'}"
                  title={routeLabel(candidate.page.url)}
                  onclick={() => activatePage(candidate)}
                >
                  {pageLabel(candidate.page, group.entries)}
                </button>
                <button
                  type="button"
                  class="flex size-4 shrink-0 items-center justify-center rounded-full text-(--solus-text-tertiary) transition-opacity group-hover/page:opacity-100 hover:bg-[var(--wash-3)] hover:text-(--solus-text-primary) focus-visible:opacity-100 {key ===
                  activeKey
                    ? 'opacity-50'
                    : 'opacity-0'}"
                  aria-label="Close {routeLabel(candidate.page.url)}"
                  onclick={() =>
                    requestClose(key, routeLabel(candidate.page.url))}
                >
                  <X class="size-2.5" />
                </button>
              </div>
            {/each}
          </div>
        {/each}
      </div>
      <button
        type="button"
        class="no-drag flex size-6 shrink-0 items-center justify-center rounded-full text-(--solus-text-tertiary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary)"
        aria-label="Open another browser page"
        title="Open another browser page"
        onclick={() => {
          choosingTarget = true;
          // The list behind this is as old as the last time the pane opened;
          // a server started since then is exactly what the user is looking for.
          void browserStore
            .loadTargets(serverId)
            .catch(failed("Couldn't scan for dev servers"));
        }}
      >
        <Plus class="size-3.5" />
      </button>
    {/if}
  </div>
  {/if}

  {#if entry && activeKey && !choosingTarget && !isOpeningTarget}
    <BrowserToolbar
      pageKey={activeKey}
      page={entry.page}
      statedViewport={statedViewport ?? entry.page.viewport}
      scale={stageScale}
      onViewport={setViewport}
      onNavigate={(action) =>
        void browserStore
          .navigate(activeKey, { kind: action })
          .catch(failed("Couldn't navigate the browser"))}
      onGoto={(url) =>
        void browserStore
          .navigate(activeKey, { kind: "goto", url })
          .catch(failed("Couldn't open that address"))}
      onRefused={refuseAddress}
      onAppearance={setAppearance}
      onClearProfile={clearProfile}
      onOpenDevTools={canInspect ? openDevTools : undefined}
      onOpenExternal={canInspect ? openExternally : undefined}
      {annotating}
      onToggleAnnotating={toggleAnnotating}
    >
      {#snippet profile()}
        <BrowserProfileChip
          set={profileSet}
          selectedId={entry.page.profileId}
          selection="page"
          onSelect={openAsProfile}
          serverId={entry.serverId}
          {projectRoot}
        />
      {/snippet}
      {#snippet capture()}
        <BrowserRecordControl
          {entry}
          {paneId}
          {surfaceVisible}
          options={evidenceOptions}
          tasks={evidenceTasks}
          cwd={pageWorktree}
          onOpenDestinations={loadEvidenceOptions}
        />
        <BrowserCaptureButton
          options={evidenceOptions}
          tasks={evidenceTasks}
          cwd={pageWorktree}
          busy={capturing}
          onOpen={loadEvidenceOptions}
          onCapture={captureEvidence}
        />
      {/snippet}
    </BrowserToolbar>
    <BrowserStage
      pageKey={activeKey}
      serverId={entry.serverId}
      page={entry.page}
      statedViewport={statedViewport ?? entry.page.viewport}
      active={surfaceVisible}
      maximized={actions.maximized}
      {captureCount}
      onViewport={setViewport}
      onScale={(value) => (stageScale = value)}
      onSize={(value) => (stageSize = value)}
      onReload={() =>
        void browserStore
          .navigate(activeKey, { kind: "reload" })
          .catch(failed("Couldn't reload the browser"))}
      annotation={annotating ? annotationTools : undefined}
      annotationBlocksSurface={Boolean(commentingMarkId)}
    />
    {#snippet annotationTools(scale: number)}
      {@const vp = statedViewport ?? entry.page.viewport}
      {#if commentingMarkId && commentingMark}
        {@const pos = commentAnchorPosition(
          commentingMark.rect,
          scale,
          { width: vp.width * scale, height: vp.height * scale },
          { width: 384, height: 96 },
        )}
        <div
          class="pointer-events-auto absolute z-10"
          style:left="{pos.left}px"
          style:top="{pos.top}px"
        >
          {#key commentingMarkId}
            <BrowserCommentPopup
              markNumber={commentingNumber}
              context={commentingContext}
              onCommit={(comment) => void commitComment(comment)}
              onSkip={skipComment}
            />
          {/key}
        </div>
      {/if}
      <div
        class="pointer-events-auto absolute bottom-4 left-1/2 max-w-full -translate-x-1/2 px-3"
      >
        <BrowserAnnotationBar
          page={entry.page}
          marked={markCount}
          onTool={(tool) =>
            void browserStore
              .setAnnotationTool(activeKey, tool)
              .catch(failed("Couldn't change the annotation tool"))}
          onClear={clearAnnotations}
          onClose={toggleAnnotating}
        />
      </div>
    {/snippet}
  {:else}
    <BrowserTargetPicker
      {targets}
      loading={browserStore.loadingTargets}
      onRefresh={() =>
        void browserStore
          .loadTargets(serverId)
          .catch(failed("Couldn't scan for dev servers"))}
      onOpen={openTarget}
      onOpenUrl={openUrl}
      onRefused={refuseAddress}
      {openingUrl}
      onCancel={entry && (!isOpeningTarget || hadPageBeforeOpen)
        ? () => (choosingTarget = false)
        : undefined}
    >
      {#snippet profile()}
        <BrowserProfileChip
          set={profileSet}
          selectedId={nextPageProfileId}
          selection="next"
          onSelect={(profileId) => (nextProfileId = profileId)}
          serverId={profileHostId}
          {projectRoot}
        />
      {/snippet}
    </BrowserTargetPicker>
    {#if !entry && offersCookiePrompt}
      <BrowserCookiePrompt
        serverId={profileHostId}
        {projectRoot}
        profileId={nextPageProfileId}
        profileName={browserProfileName(profileSet, nextPageProfileId)}
        onClose={closeCookiePrompt}
      />
    {/if}
  {/if}

  {#if closeRequest}
    <BrowserCloseConfirm
      pageLabel={closeRequest.label}
      use={closeRequest.use}
      onCancel={() => (closeRequest = null)}
      onConfirm={() => {
        const pending = closeRequest;
        closeRequest = null;
        if (pending) requestClose(pending.key, pending.label, true);
      }}
    />
  {/if}

  <PaneChrome
    onClose={actions.close}
    onToggleMaximize={actions.inPane ? actions.toggleMaximize : null}
    maximized={actions.maximized}
    closeLabel="Close browser"
  />
</div>
