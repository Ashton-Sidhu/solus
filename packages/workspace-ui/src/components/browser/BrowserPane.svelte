<script lang="ts">
  import { untrack } from "svelte";
  import { browserCaptureAttachAction, browserCaptureSession } from "./lib/capture-attachment";
  import type {
    BrowserAppearance,
    BrowserDiscoveredTarget,
    BrowserEvidenceOptions,
    BrowserEvidenceTarget,
    BrowserTarget,
    BrowserViewportRequest,
  } from "@solus/contracts/browser-types";
  import {
    BROWSER_BLANK_URL,
    BROWSER_DEFAULT_PROFILE_ID,
    browserControlAction,
    browserInputNotice,
    browserProfileName,
  } from "@solus/contracts/browser-types";
  import { localApi } from "@solus/client-core/local-api";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getWorkspaceContext } from "../../contexts";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { toasts } from "../../lib/toasts";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import { underStrip } from "../ui/lib/pane-strip";
  import { publishCopyTarget } from "../ui/lib/pane-copy-target.svelte";
  import PaneChrome from "../ui/PaneChrome.svelte";
  import BrowserAnnotationBar from "./BrowserAnnotationBar.svelte";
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
  import { groupPagesByBranch } from "./lib/page-tabs";
  import { zoomBrowserPage } from "./lib/page-shortcuts";
  import {
    shouldUseNativeBrowser,
    supportsNativeBrowser,
  } from "./lib/browser-guest";
  import { nativeSurfaces } from "./lib/native-surface-coordinator.svelte";
  import BrowserStage from "./BrowserStage.svelte";
  import { fillSize, type StageSize } from "./lib/stage-math";
  import BrowserToolbar from "./BrowserToolbar.svelte";
  import BrowserWatchBar from "./BrowserWatchBar.svelte";
  import BrowserTargetPicker from "./BrowserTargetPicker.svelte";
  import { useScope, useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import { restoreClosed } from "../../contexts/browser/library.store.svelte";
  import { checkoutGit, projectIdOf, runHost } from "../../contexts/workspace/run-location";


  let { params, paneId, surfaceVisible = true }: RouteSurfaceProps<"browser"> =
    $props();

  const session = getWorkspaceContext();
  const actions = paneActions(() => paneId);
  const isUnderStrip = underStrip();
  const serverId = $derived(params.serverId ?? session.fallbackServerId);

  const activeKey = $derived(
    params.browserPageId
      ? browserStore.keyOf(serverId, params.browserPageId)
      : null,
  );
  const entry = $derived(activeKey ? browserStore.pages.get(activeKey) : null);
  publishCopyTarget(() => entry && entry.page.url !== BROWSER_BLANK_URL
    ? { label: "Page URL", value: entry.page.url }
    : null);
  const accessNotice = $derived(entry ? browserStore.watchNotice(entry) : null);
  const watchNotice = $derived(accessNotice ?? (entry && browserInputNotice(entry.page)));
  const controlAction = $derived(entry && !accessNotice && hosts.get(entry.serverId).me.may("host.use") ? browserControlAction(entry.page) : null);
  const statedViewport = $derived(
    browserStore.requestedViewport(activeKey) ?? entry?.page.viewport,
  );
  const pages = $derived(browserStore.entries);
  const pageGroups = $derived(groupPagesByBranch(pages));
  let pageGroupsBeforeOpen = $state<typeof pageGroups | null>(null);
  const pickerPageGroups = $derived(pageGroupsBeforeOpen ?? pageGroups);
  const targets = $derived(browserStore.targetsFor(serverId));

  const projectRoot = $derived(
    entry ? projectRootOf(entry.page) : serverId === runHost(session.activeRun) ? checkoutGit(session.activeRun)?.repoRoot : undefined,
  );
  const profileHostId = $derived(entry?.serverId ?? serverId);
  const profileSet = $derived(
    browserStore.profilesFor(profileHostId, projectRoot),
  );
  let nextProfileId = $state<string | null>(null);
  const nextPageProfileId = $derived(
    nextProfileId ?? profileSet?.defaultProfileId ?? BROWSER_DEFAULT_PROFILE_ID,
  );

  const libraryProfileId = $derived(entry?.page.profileId ?? nextPageProfileId);
  const libraryProjectId = $derived(
    profileHostId === runHost(session.activeRun) ? projectIdOf(session.activeRun) ?? undefined : undefined,
  );
  const libraryLocation = $derived({
    serverId: profileHostId,
    projectRoot,
    profileId: libraryProfileId,
    projectId: libraryProjectId,
  });
  let toolbar = $state<BrowserToolbar>();
  const focused = () => surfaceVisible && !watchNotice && session.router.focusedPaneId === paneId;
  useScope("browser-pane", { active: focused });
  useKeybinding("browser-pane.address", focusAddress, { enabled: focused });
  for (const change of ["in", "out", "reset"] as const) {
    useKeybinding(`browser-pane.zoom-${change}`, () => zoomBrowserPage(activeKey, change), { enabled: () => focused() && !!activeKey });
  }
  useKeybinding("browser-pane.new", () => session.openBrowser(undefined, serverId), { enabled: focused });
  useKeybinding("browser-pane.restore", () => {
    const location = libraryLocation;
    void restoreClosed(location, async (url) => {
      const key = await browserStore.open(location.serverId, {
        target: { kind: "url", url, projectRoot: location.projectRoot }, profileId: location.profileId,
      });
      const opened = browserStore.pages.get(key);
      if (opened) showPage(opened);
    }).then((restored) => { if (!restored) toasts.info("No recently closed pages"); }).catch(failed("Could not reopen the page"));
  }, { enabled: focused });
  useKeybinding("browser-pane.find", () => toolbar?.find(), { enabled: () => focused() && !!toolbar });
  useKeybinding("browser-pane.bookmark", () => toolbar?.bookmark(), { enabled: () => focused() && !!toolbar });
  useKeybinding("browser-pane.history", () => toolbar?.history(), { enabled: () => focused() && !!toolbar });
  useKeybinding("browser-pane.hard-reload", () => {
    if (activeKey) void browserStore.navigate(activeKey, { kind: "reload", ignoreCache: true }).catch(failed("Could not reload"));
  }, { enabled: () => focused() && !!activeKey });

  let paneElement = $state<HTMLDivElement | null>(null);

  function focusAddress() {
    if (toolbar) toolbar.beginEditing();
    else paneElement?.querySelector<HTMLInputElement>('input[aria-label="Toolbar address"]')?.focus();
  }

  $effect(() => {
    if (!browserStore.isAddressRequested || !surfaceVisible || session.router.focusedPaneId !== paneId) return;
    const isReady = !!watchNotice || !!toolbar || !params.browserPageId;
    untrack(focusAddress);
    if (isReady) browserStore.isAddressRequested = false;
  });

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

  let isOpeningTarget = $state(false);
  let openingPageKey = $state<string | null>(null);
  let openingUrl = $state<string | null>(null);

  function finishOpeningTarget() {
    const openedKey = openingPageKey;
    openingPageKey = null;
    openingUrl = null;
    pageGroupsBeforeOpen = null;
    isOpeningTarget = false;
    const opened = openedKey ? browserStore.pages.get(openedKey) : undefined;
    if (opened) showPage(opened, { inPlace: true });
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

  function openBrowser(target: BrowserTarget, temporary = false) {
    if (isOpeningTarget) return;
    isOpeningTarget = true;
    pageGroupsBeforeOpen = pageGroups;
    openingUrl = target.kind === "url" ? target.url : null;
    void browserStore
      .open(serverId, { ...openRequestFor(target, projectRoot, nextProfileId), temporary })
      .then((key) => {
        openingPageKey = key;
      })
      .catch((error: Error) => {
        failed("Couldn't open that browser")(error);
        finishOpeningTarget();
      });
  }

  function openTarget(discovered: BrowserDiscoveredTarget, temporary: boolean) {
    const target: BrowserTarget = { kind: "url", url: discovered.url };
    if (discovered.worktreePath) target.worktreePath = discovered.worktreePath;
    if (discovered.branch) target.branch = discovered.branch;
    if (discovered.projectRoot) target.projectRoot = discovered.projectRoot;
    openBrowser(target, temporary);
  }

  function refuseAddress(problem: string) {
    void toasts.error("Couldn't open that address", { description: problem });
  }

  function openUrl(url: string, temporary = false) {
    const target: BrowserTarget = { kind: "url", url };
    if (projectRoot) target.projectRoot = projectRoot;
    openBrowser(target, temporary);
  }

  function setViewport(request: BrowserViewportRequest) {
    if (!activeKey || watchNotice) return;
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
    if (watchNotice) annotating = false;
    else if (entry?.page.annotationTool) annotating = true;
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
    if (!entry || entry.page.temporaryId) return;
    void browserStore
      .clearProfile(entry.serverId, projectRootOf(entry.page), entry.page.profileId)
      .catch(failed("Couldn't clear the browser profile"));
  }

  function openAsProfile(profileId: string, temporary = false) {
    const current = entry;
    if (!current) return;
    void browserStore
      .open(current.serverId, { target: current.page.target.kind === "url" ? { ...current.page.target, url: current.page.url } : current.page.target, profileId, temporary })
      .then((key) => {
        const opened = browserStore.pages.get(key);
        if (opened) showPage(opened);
      })
      .catch(failed("Couldn't open that browser page"));
  }

  function showPage(
    candidate: (typeof pages)[number],
    opts: { inPlace?: boolean } = {},
  ) {
    if (annotating && activeKey) {
      const previousKey = activeKey;
      annotating = false;
      void leaveAnnotationMode(previousKey).catch(() => {});
    }
    browserStore.activeKey = browserStore.keyOf(
      candidate.serverId,
      candidate.page.browserPageId,
    );
    session.router.navigate(
      {
        name: "browser",
        params: {
          browserPageId: candidate.page.browserPageId,
          serverId: candidate.serverId,
        },
      },
      { inPlace: opts.inPlace, replace: opts.inPlace },
    );
  }

  $effect(() => {
    if (surfaceVisible && activeKey) browserStore.activeKey = activeKey;
  });

  $effect(() => {
    const followKey = browserStore.activeKey;
    if (!entry || !followKey || followKey === activeKey) return;
    const popup = browserStore.pages.get(followKey);
    if (
      popup?.serverId === entry.serverId &&
      popup.page.openerPageId === entry.page.browserPageId
    ) {
      showPage(popup);
    }
  });

  $effect(() => {
    if (!activeKey) return;
    return browserStore.followLinks(activeKey, (opened, isBackground) => {
      if (surfaceVisible && !isBackground) {
        showPage(opened);
        return;
      }
      session.router.navigate(
        {
          name: "browser",
          params: {
            browserPageId: opened.page.browserPageId,
            serverId: opened.serverId,
          },
        },
        { background: true },
      );
    });
  });

  let hadEntry = false;
  let openerPageId: string | undefined;
  $effect(() => {
    if (entry) {
      hadEntry = true;
      openerPageId =
        entry.page.openerPageId ??
        (surfaceVisible ? entry.page.linkSource?.browserPageId : undefined);
      return;
    }
    if (!hadEntry || !params.browserPageId) return;
    hadEntry = false;
    const closedPageId = params.browserPageId;
    session.router.closeSurfacesWhere(
      (ref) =>
        ref.name === "browser" && ref.params.browserPageId === closedPageId,
    );
    const opener = openerPageId
      ? browserStore.pages.get(browserStore.keyOf(serverId, openerPageId))
      : undefined;
    if (opener) showPage(opener);
  });
</script>

<div
  bind:this={paneElement}
  class="relative flex h-full min-h-0 min-w-0 flex-col bg-(--solus-container-bg) {actions.isLeading ||
  isUnderStrip()
    ? ''
    : 'border-l border-(--solus-container-border)'}"
  onfocusin={() => session.router.focusPane(paneId)}
>
  {#if !isUnderStrip()}
    <div
      class="workspace-titlebar h-(--solus-chrome-row-h,2.5rem) shrink-0"
    ></div>
  {/if}

  {#if entry && activeKey && !isOpeningTarget}
    {#snippet control()}
      {#if controlAction}
        <button
          type="button"
          class="text-workspace-chrome shrink-0 rounded-md px-2 py-1 text-(--solus-text-primary) hover:bg-[var(--wash-2)] focus-visible:outline"
          onclick={() => entry && void browserStore.changeControl(entry).catch(failed("Could not change browser control"))}
        >
          {controlAction === "release" ? "Release control" : "Take control"}
        </button>
      {/if}
    {/snippet}
    {#if watchNotice}
    <BrowserWatchBar page={entry.page} notice={watchNotice} {control} />
    {:else}
    <BrowserToolbar
      bind:this={toolbar}
      {control}
      copyPage={(temporary) => entry && openAsProfile(entry.page.profileId, temporary)}
      location={libraryLocation}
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
        {#if entry.page.temporaryId}
          <span class="text-chrome-dense rounded-full bg-[var(--wash-2)] px-2 py-1">Private</span>
        {:else}
        <BrowserProfileChip
          set={profileSet}
          selectedId={entry.page.profileId}
          selection="page"
          onSelect={openAsProfile}
          serverId={entry.serverId}
          {projectRoot}
        />
        {/if}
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
    {/if}
    <BrowserStage
      pageKey={activeKey}
      serverId={entry.serverId}
      page={entry.page}
      statedViewport={statedViewport ?? entry.page.viewport}
      active={surfaceVisible}
      maximized={actions.maximized}
      watchOnly={watchNotice !== null}
      {captureCount}
      onViewport={setViewport}
      onScale={(value) => (stageScale = value)}
      onSize={(value) => (stageSize = value)}
      onReload={() =>
        void browserStore
          .navigate(activeKey, { kind: "reload" })
          .catch(failed("Couldn't reload the browser"))}
      annotation={annotating && !watchNotice ? annotationTools : undefined}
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
      visible={surfaceVisible}
      location={libraryLocation}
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
      pageGroups={pickerPageGroups}
      onShowPage={(candidate) => showPage(candidate, { inPlace: true })}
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

  <PaneChrome
    onClose={actions.close}
    onToggleMaximize={actions.inPane ? actions.toggleMaximize : null}
    maximized={actions.maximized}
    closeLabel="Close browser"
  />
</div>
