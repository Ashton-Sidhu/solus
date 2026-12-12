<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import { uuid } from "@solus/contracts/uuid";
  import { FileTree } from "@pierre/trees";
  import { changedFileKind, filterChangedFiles, type ChangeKind } from "@solus/client-core/change-breakdown";
  import DiffActionBar from "./DiffActionBar.svelte";
  import { diffViewPreferences } from "../../lib/diff-view-preferences.svelte";
  import DiffToolbar, { type HeaderStats } from "./DiffToolbar.svelte";
  import ReviewPanelHeader from "./ReviewPanelHeader.svelte";
  import {
    toChangedFileSummaries,
    type GuideHeaderActions,
    type ReviewScopeKind,
  } from "./lib/review-header";
  import { isStackedPane } from "../../lib/pane-width";
  import DiffEmptyState from "./DiffEmptyState.svelte";
  import DiffErrorState from "./DiffErrorState.svelte";
  import DiffLoadingSkeleton from "./DiffLoadingSkeleton.svelte";
  import DiffMobileFileSheet from "./DiffMobileFileSheet.svelte";
  import DiffCommentsPopover from "./DiffCommentsPopover.svelte";
  import DiffStream from "./DiffStream.svelte";
  import { FindBar } from "../ui/find-bar";
  import DiffResizableContent from "./DiffResizableContent.svelte";
  import { DiffState, type DiffFindMatch } from "../../lib/diff-state.svelte";
  import { orderDiffFiles } from "../../lib/diff-order";
  import { requestInputFocus } from "../../lib/inputFocus";
  import {
    toGitStatusEntries,
    toTreeDisplayPath,
    diffFilePath,
    diffHeaderStats,
  } from "../../lib/diffTreeAdapter";
  import {
    getWorkspaceContext,
    getSettingsContext,
    runtime,
  } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import {
    addDiffComment,
    removeDiffComment,
    restoreDiffComment,
    setDiffCommentDraft,
    updateDiffComment,
    updateDiffCommentDraftValue,
  } from "../../lib/diff-comments";
  import {
    InlineCommentDraft,
    setInlineCommentDraft,
  } from "./diff-comment-draft.store.svelte";
  import FileOpenMenuItems from "../files/FileOpenMenuItems.svelte";
  import { fileOpenEditors, fileOpenPath, fileOpenRoute, openFileAction, type FileOpenAction } from "../files/lib/file-open-actions";
  import * as ContextMenu from "../ui/context-menu";
  import {
    useKeybinding,
    useScope,
  } from "../../lib/keybindings/use-keybinding.svelte";
  import type { DiffComment, DiffScope, GitCheckout, IpcContext } from "@solus/contracts/types";
  import type { ReviewComment } from "@solus/contracts/providers";
  import type { DiffReviewThread } from "./lib/interdiff-annotations";
  import { viewedFilesStatus, type DiffViewedFiles } from "./lib/viewed-toggle";
  import {
    mountDiffFileTree,
    uniqueDiffTreePaths,
  } from "./lib/diff-file-tree";
  import type { HostApi } from "@solus/client-core/host-api";
  import type { FileDiffContentsLoader, FileDiffMetadata } from "@pierre/diffs";
  import type { ReviewView } from "../../contexts/workspace/routing/route-registry";
  import type { PaneId } from "../../contexts/workspace/routing/location";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { worktreeDisplayName } from "../../lib/git-context";
  import CodeIntelPopover from "../code-intel/CodeIntelPopover.svelte";
  import { codeIntelStore } from "../code-intel/code-intel.store.svelte";
  import { symbolAvailability } from "../code-intel/lib/symbol-card";
  import type { CodeSymbolHit } from "../code-intel/lib/hit-test";
  import type { CodeSymbolAvailability, CodeSymbolLookup } from "../code-intel/lib/symbol-card";
  import { checkoutGit } from "../../contexts/workspace/run-location";
  import { joinHostPath } from "@solus/contracts/host-path";
  import { diffRepositoryTurns } from "./diff-repository-turns.store.svelte";
  import {
    commentsOfRepository,
    diffFileOfSessionPath,
    sessionPathOfDiffFile,
    type DiffRepository,
  } from "./lib/diff-repositories";

  type ExternalDiffCommentSave = {
    id?: string;
    filePath: string;
    startLine: number;
    endLine: number;
    side: "old" | "new";
    selectedCode: string;
    comment: string;
    createdAt?: number;
  };

  let {
    tabId,
    paneId,
    getCtx,
    getApi: getApiProp,
    projectPath,
    workingTreePreviewRoot,
    worktreePath,
    worktreeBranch,
    targetBranch,
    reviewLabel,
    isWorktree = false,
    onClose,
    initialScope = { kind: "session" },
    reviewScope = null,
    onSelectScope,
    repositories = [],
    repository = null,
    onSelectRepository,
    initialFilePath,
    navigationRequestId,
    embedded = false,
    bordered = true,
    hasHostHeaderRow = false,
    commentingDisabled = false,
    commitSha = null,
    onClearCommitScope,
    externalComments = null,
    onExternalCommentSave,
    onExternalCommentDelete,
    reviewThreads = [],
    patchOverride = null,
    patchOverrideFileLoader,
    emptyState,
    onThreadReply,
    onThreadResolve,
    view = $bindable("diff"),
    viewTabs,
    mapView,
    guideView,
    lensView,
    initialSkeletonVisible = false,
    onToggleMaximize = null,
    maximized = false,
    guide,
    feedbackToNewSession = false,
    feedbackSessionTarget,
    viewedFiles = null,
  }: {
    tabId: string;
    paneId?: PaneId;
    getCtx?: () => IpcContext;
    getApi?: () => HostApi;
    projectPath: string;
    workingTreePreviewRoot?: string;
    worktreePath?: string;
    worktreeBranch: string;
    targetBranch: string;
    reviewLabel?: string;
    isWorktree?: boolean;
    onClose: () => void;
    initialScope?: DiffScope;
    reviewScope?: ReviewScopeKind | null;
    onSelectScope?: (scope: DiffScope | undefined) => void;
    repositories?: DiffRepository[];
    repository?: DiffRepository | null;
    onSelectRepository?: (path: string) => Promise<void>;
    initialFilePath?: string;
    navigationRequestId?: number;
    embedded?: boolean;
    bordered?: boolean;
    hasHostHeaderRow?: boolean;
    commentingDisabled?: boolean;
    commitSha?: string | null;
    onClearCommitScope?: () => void;
    externalComments?: DiffComment[] | null;
    onExternalCommentSave?: (comment: ExternalDiffCommentSave) => void;
    onExternalCommentDelete?: (id: string) => void;
    reviewThreads?: DiffReviewThread[];
    patchOverride?: string | null;
    patchOverrideFileLoader?: FileDiffContentsLoader;
    emptyState?: { title: string; description: string };
    onThreadReply?: (threadId: string, body: string) => Promise<ReviewComment>;
    onThreadResolve?: (threadId: string, resolved: boolean) => Promise<void>;
    view?: ReviewView;
    viewTabs?: Snippet;
    mapView?: Snippet<[FileDiffMetadata[]]>;
    guideView?: Snippet<[FileDiffMetadata[]]>;
    lensView?: Snippet;
    initialSkeletonVisible?: boolean;
    onToggleMaximize?: (() => void) | null;
    maximized?: boolean;
    guide?: GuideHeaderActions;
    feedbackToNewSession?: boolean;
    feedbackSessionTarget?: {
      workingDirectory: string;
      gitContext: GitCheckout | null;
      serverId?: string;
    };
    viewedFiles?: DiffViewedFiles | null;
  } = $props();

  const usesReviewBand = $derived(!!viewTabs && !hasHostHeaderRow && !embedded);

  const hasExternalCommentStore = $derived(externalComments !== null);

  const session = getWorkspaceContext();
  const theme = getSettingsContext();
  const sess = $derived(session.sessionFor(tabId));
  const getApi = () => getApiProp?.() ?? session.apiFor(tabId);
  const editorServerId = $derived(serverConnections.serverIdForApi(getApi()));
  const openRoute = $derived(fileOpenRoute(editorServerId));
  const fileOpenRoot = $derived(worktreePath ?? projectPath ?? "");
  const canOpenFileActions = $derived(!!openRoute && !!fileOpenPath(openRoute, fileOpenRoot, "."));
  const canOpenConfiguredEditor = $derived(canOpenFileActions && !!openRoute && fileOpenEditors(openRoute, fileOpenRoot).some((editor) => editor.id === theme.defaultEditor));
  let fileActions = $state<{ path: string; absolutePath: string; x: number; y: number; serverId: string; cwd: string } | null>(null);

  const draft = new InlineCommentDraft();
  setInlineCommentDraft(draft);

  const repositoryPath = $derived(
    repository && !repository.isWorkingDirectory ? repository.path : undefined,
  );

  const diffState = new DiffState({
    session,
    getTabId: () => tabId,
    getCtx: () => getCtx?.() ?? session.ctxFor(tabId),
    getApi,
    getRepositoryPath: () => repositoryPath,
  });
  const diff = $derived(diffState.diff);
  const loadError = $derived(diffState.loadError);

  export function currentPatch(): string {
    return diffState.patch;
  }

  const SKELETON_DELAY_MS = 120;
  const SKELETON_MIN_MS = 140;
  let showLoading = $state(untrack(() => initialSkeletonVisible));
  let skeletonShownAt = untrack(() => showLoading) ? performance.now() : 0;
  $effect(() => {
    if (diffState.loading) {
      if (showLoading) return;
      const timer = setTimeout(() => {
        skeletonShownAt = performance.now();
        showLoading = true;
      }, SKELETON_DELAY_MS);
      return () => clearTimeout(timer);
    }
    if (!showLoading) return;
    const remaining = SKELETON_MIN_MS - (performance.now() - skeletonShownAt);
    if (remaining <= 0) {
      showLoading = false;
    } else {
      const timer = setTimeout(() => {
        showLoading = false;
      }, remaining);
      return () => clearTimeout(timer);
    }
  });

  const workingDirectoryTurns = $derived(
    session.lifecycle.turnSnapshots[session.tabs[tabId]?.sessionId ?? ""] ?? [],
  );
  const folderTurns = $derived(
    repositoryPath
      ? diffRepositoryTurns.turnsFor(session.tabs[tabId]?.sessionId ?? "", repositoryPath)
      : undefined,
  );
  const turns = $derived(repositoryPath ? (folderTurns ?? []) : workingDirectoryTurns);
  function refreshRepositoryTurns() {
    if (!sess || !repositoryPath) return;
    void diffRepositoryTurns.refresh(getApi(), session.ctxFor(tabId), sess.id, repositoryPath);
  }
  $effect(() => {
    void workingDirectoryTurns;
    void repositoryPath;
    untrack(refreshRepositoryTurns);
  });
  let selectedScope = $state<DiffScope>({ kind: "session" });
  const selectedTurnIndex = $derived(
    selectedScope.kind === "turn" ? selectedScope.index : null,
  );
  const isWorkingTreeScope = $derived(selectedScope.kind === "working-tree");
  const workingTreePreview = $derived(
    patchOverride === null && workingTreePreviewRoot && (isWorkingTreeScope || selectedScope.kind === "branch")
      ? {
          scope: selectedScope.kind,
          root: workingTreePreviewRoot,
          serverId: editorServerId,
        }
      : undefined,
  );
  const startsNewFeedbackSession = $derived(
    isWorkingTreeScope || feedbackToNewSession,
  );
  const initialScopeKey = $derived(
    `${repositoryPath ?? ""}\n${
      initialScope.kind === "turn"
        ? `turn:${initialScope.index}`
        : initialScope.kind === "pr"
          ? `pr:${initialScope.baseSha}`
          : initialScope.kind
    }`,
  );

  let panelWidth = $state(0);
  const stacked = $derived(isStackedPane(panelWidth));
  let commentsPopoverOpen = $state(false);
  let commentsAnchorEl: HTMLButtonElement | null = $state(null);
  let treeCollapsed = $state(true);
  let mobileTreeOpen = $state(false);
  let treeInstance: FileTree | null = $state(null);
  let streamRef: DiffStream | null = $state(null);
  let findBarRef: FindBar | null = $state(null);
  let findOpen = $state(false);
  let findQuery = $state("");
  let findIndex = $state(0);
  let hasMountedMap = $state(untrack(() => view === "map"));
  let hasMountedGuide = $state(untrack(() => view === "guide"));
  let hasMountedLens = $state(untrack(() => view === "lens"));
  $effect(() => {
    if (view === "map") hasMountedMap = true;
    else if (view === "guide") hasMountedGuide = true;
    else if (view === "lens") hasMountedLens = true;
  });

  function showDiffView() {
    if (view !== "diff") view = "diff";
  }

  export function shownFilePath(): string | null {
    return view === "diff" ? streamRef?.getFocusedFile() ?? null : null;
  }

  export async function openFileFromMap(displayPath: string) {
    const fullPath = toFullPath(displayPath);
    view = "diff";
    revealFilteredFile(fullPath);
    await tick();
    draft.clear();
    streamRef?.scrollToFile(fullPath);
    syncTreeTo(fullPath);
  }
  const TREE_AUTO_CLOSE_WIDTH = 640;
  $effect(() => {
    if (stacked || (panelWidth > 0 && panelWidth < TREE_AUTO_CLOSE_WIDTH)) {
      treeCollapsed = true;
    }
  });

  function restoreDraftIfAny() {
    const saved = sess?.diffCommentDraft;
    if (!saved) return;
    draft.range = {
      startLine: saved.startLine,
      endLine: saved.endLine,
      side: saved.side,
    };
    draft.filePath = saved.filePath;
    draft.editingCommentId = saved.editingCommentId;
    draft.value = saved.value;
  }

  async function startLoad() {
    if (patchOverride !== null) {
      diffState.setPatch(selectedScope, patchOverride);
      return;
    }
    await diffState.refresh(selectedScope);
  }

  let mounted = false;
  let prevInitialScopeKey = untrack(() => initialScopeKey);
  $effect(() => {
    const key = initialScopeKey;
    if (!mounted) return;
    if (key === prevInitialScopeKey) return;
    prevInitialScopeKey = key;
    selectedScope = initialScope;
    showAllFiles = false;
    draft.clear();
    const showsFirstFile = hasPendingScopeChoice;
    hasPendingScopeChoice = false;
    void startLoad().then(() => {
      if (showsFirstFile) void scrollToFirstFile();
    });
  });

  let prevPatchOverride = untrack(() => patchOverride);
  $effect(() => {
    const patch = patchOverride;
    if (!mounted || patch === prevPatchOverride) return;
    prevPatchOverride = patch;
    selectedScope = initialScope;
    showAllFiles = false;
    draft.clear();
    void startLoad();
  });

  onMount(() => {
    mounted = true;
    selectedScope = initialScope;
    if (sess) void session.lifecycle.refreshTurnSnapshots(sess.id);
    void startLoad();
    restoreDraftIfAny();
    return () => {
      diffState.dispose();
    };
  });

  let seenTurns = untrack(() => ({ repositoryPath, count: turns.length, known: !repositoryPath || !!folderTurns }));
  $effect(() => {
    const next = { repositoryPath, count: turns.length, known: !repositoryPath || !!folderTurns };
    const previous = seenTurns;
    seenTurns = next;
    if (next.repositoryPath !== previous.repositoryPath || !previous.known) return;
    if (next.count !== previous.count) void startLoad();
  });

  const LIVE_REFRESH_DEBOUNCE_MS = 600;
  const changedFilesSignal = $derived((sess?.sessionChangedFiles ?? []).join("\n"));
  let prevChangedFilesSignal = untrack(() => changedFilesSignal);
  $effect(() => {
    const signal = changedFilesSignal;
    if (signal === prevChangedFilesSignal) return;
    prevChangedFilesSignal = signal;
    if (patchOverride !== null || selectedScope.kind === "turn" || selectedScope.kind === "pr") return;
    const timer = setTimeout(() => {
      void diffState.refresh(selectedScope, { silent: true });
    }, LIVE_REFRESH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  let manualRefreshing = $state(false);
  async function handleManualRefresh() {
    if (manualRefreshing) return;
    manualRefreshing = true;
    refreshRepositoryTurns();
    const startedAt = performance.now();
    if (patchOverride !== null) diffState.setPatch(selectedScope, patchOverride);
    else await diffState.refresh(selectedScope, { silent: true });
    const remaining = 400 - (performance.now() - startedAt);
    if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));
    manualRefreshing = false;
  }

  function resetForNewTranscript() {
    selectedScope = initialScope;
    showAllFiles = false;
    draft.clear();
    diffState.dispose();
    if (sess) void session.lifecycle.refreshTurnSnapshots(sess.id);
    void startLoad();
  }

  let prevTabId = untrack(() => tabId);
  $effect(() => {
    if (tabId === prevTabId) return;
    prevTabId = tabId;
    commentsPopoverOpen = false;
    resetForNewTranscript();
    restoreDraftIfAny();
  });

  let prevAgentSessionId = untrack(() => sess?.agentSessionId ?? null);
  $effect(() => {
    const current = sess?.agentSessionId ?? null;
    if (current === prevAgentSessionId) return;
    prevAgentSessionId = current;
    resetForNewTranscript();
  });

  let showAllFiles = $state(false);
  const selectedKinds = $derived(showAllFiles ? null : diffViewPreferences.changeKinds);

  function selectKinds(kinds: ChangeKind[] | null) {
    showAllFiles = false;
    diffViewPreferences.setChangeKinds(kinds);
  }
  const allFiles = $derived(diff ? diffState.fileDiffs : []);
  const visibleFiles = $derived(filterChangedFiles(allFiles, selectedKinds, diffFilePath));
  const treeFiles = $derived(view === "diff" ? visibleFiles : allFiles);

  function revealFilteredFile(path: string) {
    if (selectedKinds !== null && !selectedKinds.includes(changedFileKind(path))) showAllFiles = true;
  }

  const sessionComments = $derived(
    externalComments ?? (sess?.diffComments?.slice() ?? []),
  );
  const diffComments = $derived(commentsOfRepository(sessionComments, repository, repositories));
  const SPLIT_MIN_WIDTH = 640;
  const effectiveDiffStyle = $derived<"unified" | "split">(
    diffViewPreferences.diffStyle === "split" && panelWidth > 0 && panelWidth < SPLIT_MIN_WIDTH
      ? "unified"
      : diffViewPreferences.diffStyle,
  );

  const branchContext = $derived(
    isWorktree ? `${worktreeBranch} → ${targetBranch}` : undefined,
  );
  const displayedWorktreeBranch = $derived(worktreeDisplayName(worktreeBranch));
  const displayedBranchContext = $derived(
    isWorktree ? `${displayedWorktreeBranch} → ${targetBranch}` : undefined,
  );

  const headerStats = $derived.by((): HeaderStats | null => {
    if (!diff) return null;
    return diffHeaderStats(treeFiles);
  });

  const reviewBranchLabel = $derived(
    reviewLabel
      ? reviewLabel
      : isWorkingTreeScope
      ? "Uncommitted"
      : isWorktree
        ? displayedWorktreeBranch
        : ((repositoryPath ? null : checkoutGit(sess?.run)?.branch) ?? worktreeBranch),
  );
  const reviewChangedFiles = $derived(toChangedFileSummaries(allFiles));

  async function handleTurnSelect(index: number | null) {
    const next: DiffScope =
      index === null ? { kind: "session" } : { kind: "turn", index };
    if (onSelectScope) {
      selectHostScope(next);
      return;
    }
    selectedScope = next;
    draft.clear();
    await startLoad();
    await scrollToFirstFile();
  }

  let hasPendingScopeChoice = false;
  function selectHostScope(next: DiffScope | undefined) {
    hasPendingScopeChoice = true;
    onSelectScope?.(next);
  }

  async function scrollToFirstFile() {
    await tick();
    const first = orderedFiles[0] ? diffFilePath(orderedFiles[0]) : undefined;
    if (first) {
      await tick();
      streamRef?.scrollToFile(first);
    }
  }

  let allCollapsed = $state(false);
  function toggleCollapseAll() {
    allCollapsed = !allCollapsed;
    streamRef?.setAllCollapsed(allCollapsed);
  }
  let pendingNavigate: { path: string; line?: number; side: "old" | "new" } | null =
    $state(null);

  export function navigateTo(
    path: string,
    line?: number,
    side: "old" | "new" = "new",
  ) {
    pendingNavigate = { path, line, side };
  }

  let handledNavigationRequestId = 0;
  $effect(() => {
    const requestId = navigationRequestId;
    const path = initialFilePath;
    if (!path || requestId == null || requestId === handledNavigationRequestId)
      return;
    handledNavigationRequestId = requestId;
    navigateTo(path);
  });

  $effect(() => {
    const nav = pendingNavigate;
    const stream = streamRef;
    if (!nav || !diff || diffState.loading) return;
    showDiffView();
    revealFilteredFile(nav.path);
    if (!stream) return;
    pendingNavigate = null;
    void tick().then(() => {
      stream.ensureExpanded(nav.path);
      if (nav.line != null) stream.scrollToLine(nav.path, nav.line, nav.side);
      else stream.scrollToFile(nav.path);
    });
  });

  function saveFileAsWork(path: string) {
    const fileRoot = worktreePath ?? projectPath;
    void session.saveFileAsWork({ serverId: editorServerId, cwd: fileRoot, path });
  }

  function showFileActions(path: string, x: number, y: number) {
    const absolutePath = openRoute && fileOpenPath(openRoute, fileOpenRoot, path);
    if (!absolutePath) return;
    fileActions = { path, absolutePath, x, y, serverId: editorServerId, cwd: fileOpenRoot };
  }

  function runFileAction(action: FileOpenAction, path: string) {
    void openFileAction(action, {
      path, serverId: editorServerId, cwd: fileOpenRoot, api: getApi(),
      ctx: getCtx?.() ?? session.ctxFor(tabId),
      fallbackTerminalId: theme.fallbackTerminal ?? undefined,
    });
  }

  function selectFileAction(action: FileOpenAction) {
    const target = fileActions;
    if (!target || target.serverId !== editorServerId || target.cwd !== fileOpenRoot) return;
    fileActions = null;
    runFileAction(action, target.path);
  }

  let symbolLookup = $state<CodeSymbolLookup | null>(null);

  function symbolLookupForHit(path: string, hit: CodeSymbolHit): CodeSymbolLookup | null {
    if (hit.side === "old") return null;
    const root = worktreePath ?? projectPath;
    if (!root) return null;
    const api = getApi();
    return {
      serverId: serverConnections.serverIdForApi(api),
      api,
      ctx: getCtx?.() ?? session.ctxFor(tabId),
      root,
      path,
      line: hit.line - 1,
      character: hit.character,
      token: hit.token,
      anchor: hit.anchor,
    };
  }

  function handleSymbolHit(path: string, hit: CodeSymbolHit) {
    symbolLookup = symbolLookupForHit(path, hit);
  }

  async function availabilityOfSymbol(path: string, hit: CodeSymbolHit): Promise<CodeSymbolAvailability> {
    const lookup = symbolLookupForHit(path, hit);
    if (!lookup) return "none";
    try {
      const result = await codeIntelStore.symbolAt(lookup.serverId, lookup.api, lookup.ctx, {
        cwd: lookup.root,
        path: lookup.path,
        line: lookup.line,
        character: lookup.character,
      });
      return symbolAvailability(result);
    } catch {
      return "none";
    }
  }

  function openSymbolLocation(path: string, line: number) {
    const root = symbolLookup?.root;
    symbolLookup = null;
    if (!root) return;
    session.openFileInFiles({ path: joinHostPath(root, path), line }, tabId);
  }

  function handleStreamLineRange(
    filePath: string,
    start: number,
    end: number,
    side: "old" | "new",
  ) {
    if (commentingDisabled) return;
    const sameDraft = draft.filePath === filePath && draft.editingCommentId === null;
    draft.range = { startLine: start, endLine: end, side };
    draft.filePath = filePath;
    if (!sameDraft) {
      draft.editingCommentId = null;
      draft.value = "";
    }
    persistDraft();
  }

  function handleLineClearSelect(_filePath: string) {
    if (!draft.filePath) {
      draft.range = null;
    }
  }

  function persistDraft() {
    if (!draft.filePath || !draft.range) {
      setDiffCommentDraft(sess, null);
      return;
    }
    setDiffCommentDraft(sess, {
      filePath: draft.filePath,
      startLine: draft.range.startLine,
      endLine: draft.range.endLine,
      side: draft.range.side,
      editingCommentId: draft.editingCommentId,
      value: draft.value,
    });
  }

  function resetCommentForm() {
    draft.clear();
    setDiffCommentDraft(sess, null);
    streamRef?.clearSelectedLines();
  }

  $effect(() => {
    if (commentingDisabled) untrack(() => resetCommentForm());
  });

  function handleSaveComment(comment: string) {
    if (hasExternalCommentStore && onExternalCommentSave) {
      if (draft.editingCommentId) {
        const existing = diffComments.find((c) => c.id === draft.editingCommentId);
        if (existing) onExternalCommentSave({ ...existing, comment });
        resetCommentForm();
        return;
      }
      if (!draft.range || !draft.filePath) return;
      const range = draft.range;
      const file = draft.filePath;
      onExternalCommentSave({
        filePath: file,
        startLine: range.startLine,
        endLine: range.endLine,
        side: range.side,
        selectedCode: diffState.selectedTextForRange(file, range),
        comment,
      });
      resetCommentForm();
      return;
    }
    if (draft.editingCommentId) {
      updateDiffComment(sess, draft.editingCommentId, comment);
      draft.clear();
      setDiffCommentDraft(sess, null);
      return;
    }
    if (!draft.range || !draft.filePath) return;

    const range = draft.range;
    const file = draft.filePath;

    const newComment: DiffComment = {
      id: uuid(),
      filePath: sessionPathOfDiffFile(repository, repositories, file),
      startLine: range.startLine,
      endLine: range.endLine,
      side: range.side,
      selectedCode: diffState.selectedTextForRange(file, range),
      comment,
      createdAt: Date.now(),
    };

    draft.clear();
    setDiffCommentDraft(sess, null);
    addDiffComment(sess, newComment);
  }

  function handleCancelComment() {
    draft.clear();
    setDiffCommentDraft(sess, null);
  }

  function handleEditComment(c: DiffComment) {
    draft.range = {
      startLine: c.startLine,
      endLine: c.endLine,
      side: c.side,
    };
    draft.editingCommentId = c.id;
    draft.filePath = c.filePath;
    draft.value = c.comment;
    persistDraft();
  }

  function handleDeleteComment(id: string) {
    if (hasExternalCommentStore) {
      onExternalCommentDelete?.(id);
      return;
    }
    const list = sess?.diffComments;
    if (!list) return;
    const index = list.findIndex((c) => c.id === id);
    if (index === -1) return;
    const comment = list[index];
    removeDiffComment(sess, id);
    toasts.undo("Comment deleted", () => restoreDiffComment(sess, comment, index));
  }

  async function navigateToComment(comment: DiffComment) {
    const file = diffFileOfSessionPath(repositories, comment.filePath);
    draft.range = {
      startLine: comment.startLine,
      endLine: comment.endLine,
      side: comment.side,
    };
    if (file.repository && file.repository.path !== repository?.path && onSelectRepository) {
      await onSelectRepository(file.repository.path);
      navigateTo(file.path, comment.endLine, comment.side);
      return;
    }
    showDiffView();
    revealFilteredFile(file.path);
    void tick().then(() => streamRef?.scrollToLine(file.path, comment.endLine, comment.side));
  }

  const navigableThreads = $derived(reviewThreads.filter((t) => t.line != null));

  function navigateToThread(t: DiffReviewThread) {
    if (t.line == null) return;
    const line = t.line;
    const side = t.side === "LEFT" ? "old" : "new";
    draft.range = { startLine: line, endLine: line, side };
    showDiffView();
    revealFilteredFile(t.filePath);
    void tick().then(() => streamRef?.scrollToLine(t.filePath, line, side));
  }

  const findMatches = $derived.by<DiffFindMatch[]>(() => {
    if (findQuery.trim().length < 2) return [];
    return diffState.findMatches(
      findQuery,
      orderedFiles.map((f) => f.name),
    );
  });
  const activeMatch = $derived<DiffFindMatch | null>(
    findMatches[findIndex] ?? null,
  );

  $effect(() => {
    const len = findMatches.length;
    if (findIndex >= len) findIndex = len === 0 ? 0 : len - 1;
    else if (findIndex < 0) findIndex = 0;
  });
  $effect(() => {
    streamRef?.setFindMatches(findMatches);
  });
  $effect(() => {
    streamRef?.setFindActive(activeMatch);
  });

  function openFind() {
    if (treeFiles.length === 0) return;
    showDiffView();
    findOpen = true;
    void tick().then(() => findBarRef?.focusInput());
  }

  function closeFind() {
    findOpen = false;
    findQuery = "";
    findIndex = 0;
    streamRef?.clearFind();
    requestInputFocus();
  }

  async function revealMatch(match: DiffFindMatch) {
    streamRef?.ensureExpanded(match.path);
    await tick();
    streamRef?.scrollToLine(match.path, match.lineNo, match.side);
    streamRef?.setFindActive(match);
  }

  async function revealFirstMatch() {
    await tick();
    const match = findMatches[0];
    if (match) await revealMatch(match);
  }

  async function findNav(dir: 1 | -1) {
    const total = findMatches.length;
    if (total === 0) return;
    findIndex = (((findIndex + dir) % total) + total) % total;
    await revealMatch(findMatches[findIndex]);
    findBarRef?.focusInput(false);
  }

  useScope("diff-panel");

  useKeybinding("diff-panel.close", () => {
    if (findOpen) {
      closeFind();
      return;
    }
    if (commentsPopoverOpen) {
      commentsPopoverOpen = false;
      return;
    }
    if (draft.filePath) handleCancelComment();
    else if (draft.range) draft.range = null;
    else onClose();
  });
  useKeybinding("diff-panel.next-file", () => cycleFile(1));
  useKeybinding("diff-panel.prev-file", () => cycleFile(-1));
  useKeybinding("diff-panel.start-comment", () => startCommentOnCurrentLine());
  useKeybinding("diff-panel.next-comment", () => cycleComment(1));
  useKeybinding("diff-panel.prev-comment", () => cycleComment(-1));
  useKeybinding("diff-panel.next-turn", () => cycleTurn(1));
  useKeybinding("diff-panel.prev-turn", () => cycleTurn(-1));
  useKeybinding("diff-panel.toggle-view", () =>
    diffViewPreferences.setDiffStyle(diffViewPreferences.diffStyle === "unified" ? "split" : "unified"),
  );
  useKeybinding("diff-panel.toggle-token-hl", () => diffViewPreferences.toggleTokenHighlight());
  useKeybinding("diff-panel.toggle-tree", () => toggleTreeCollapsed());
  useKeybinding("diff-panel.refresh", () => void handleManualRefresh());
  useKeybinding("diff-panel.submit", () => submitFromShortcut());
  useKeybinding("diff-panel.find", () => openFind());

  async function submitFromShortcut() {
    handleBeforeSend();
    if (hasExternalCommentStore) return;
    const general = sess?.diffGeneralComment?.trim() ?? "";
    const sent = startsNewFeedbackSession
      ? await session.submitDiffFeedbackToNewSession({
          generalComment: general,
          filePath: draft.filePath && sessionPathOfDiffFile(repository, repositories, draft.filePath),
          diffText: diffState.patch,
          branchContext,
          sourceTabId: tabId,
          sessionTarget: feedbackSessionTarget,
        })
      : session.submitDiffFeedback(general, tabId);
    if (sent) onClose();
  }

  function cycleFile(dir: 1 | -1) {
    const paths = orderedFiles.map((f) => diffFilePath(f));
    if (paths.length === 0) return;
    const current = streamRef?.getFocusedFile();
    const idx = current ? paths.indexOf(current) : -1;
    const next = ((idx === -1 ? 0 : idx + dir) + paths.length) % paths.length;
    draft.clear();
    showDiffView();
    revealFilteredFile(paths[next]);
    void tick().then(() => {
      streamRef?.scrollToFile(paths[next]);
      syncTreeTo(paths[next]);
    });
  }

  function cycleTurn(dir: 1 | -1) {
    if (embedded || isWorkingTreeScope || patchOverride !== null) return;
    if (turns.length === 0) return;
    if (selectedTurnIndex === null) {
      void handleTurnSelect(
        dir === 1 ? turns[0].index : turns[turns.length - 1].index,
      );
      return;
    }
    const idx = turns.findIndex((t) => t.index === selectedTurnIndex);
    const next = idx + dir;
    if (next < 0 || next >= turns.length) void handleTurnSelect(null);
    else void handleTurnSelect(turns[next].index);
  }

  function cycleComment(dir: 1 | -1) {
    if (diffComments.length === 0) return;
    const current = streamRef?.getFocusedFile();
    const idx = diffComments.findIndex(
      (c) =>
        c.filePath === current &&
        draft.range?.startLine === c.startLine &&
        draft.range?.endLine === c.endLine &&
        draft.range?.side === c.side,
    );
    const next =
      ((idx === -1 ? 0 : idx + dir) + diffComments.length) %
      diffComments.length;
    const comment = diffComments[next];
    void navigateToComment({ ...comment, filePath: sessionPathOfDiffFile(repository, repositories, comment.filePath) });
  }

  function startCommentOnCurrentLine() {
    if (commentingDisabled) return;
    const file = streamRef?.getFocusedFile();
    if (!file) return;
    if (draft.range) {
      draft.filePath = file;
      draft.editingCommentId = null;
      draft.value = "";
      persistDraft();
    }
  }

  function handleBeforeSend() {
    if (draft.filePath && draft.value.trim().length > 0) {
      handleSaveComment(draft.value.trim());
    }
  }

  const pendingFormHasContent = $derived(
    draft.filePath !== null && draft.value.trim().length > 0,
  );

  const diffLoadedAnnouncement = $derived.by(() => {
    if (showLoading || loadError) return "";
    if (!headerStats) return "";
    const f = headerStats.files;
    return `${f} file${f === 1 ? "" : "s"} changed, ${headerStats.additions} additions, ${headerStats.deletions} deletions.`;
  });

  const treePaths = $derived(treeFiles.map((f) => diffFilePath(f)));
  const displayedTreePaths = $derived(
    uniqueDiffTreePaths(treePaths.map((p) => toTreeDisplayPath(p))),
  );
  const fullPathByDisplay = $derived.by(() => {
    const map = new Map<string, string>();
    for (const path of treePaths) {
      map.set(toTreeDisplayPath(path), path);
    }
    return map;
  });
  const treeGitStatus = $derived(toGitStatusEntries(treeFiles));

  const orderedFiles = $derived(orderDiffFiles(treeFiles));

  function toFullPath(p: string): string {
    return fullPathByDisplay.get(p) ?? p;
  }

  function toggleTreeCollapsed() {
    treeCollapsed = !treeCollapsed;
  }

  function syncTreeTo(path: string) {
    if (!treeInstance) return;
    const displayPath = toTreeDisplayPath(path);
    const current = treeInstance.getSelectedPaths();
    if (current.length === 1 && current[0] === displayPath) return;
    for (const p of current) treeInstance.getItem(p)?.deselect();
    treeInstance.getItem(displayPath)?.select();
  }

  function handleTreeSelect(path: string) {
    const fullPath = toFullPath(path);
    draft.clear();
    streamRef?.scrollToFile(fullPath);
  }

  async function handleMobileFileSelect(path: string) {
    draft.clear();
    mobileTreeOpen = false;
    if (view !== "diff") {
      view = "diff";
      await tick();
    }
    streamRef?.scrollToFile(path);
  }

  function mountFileTree(node: HTMLDivElement) {
    const mounted = mountDiffFileTree({
      node,
      paths: displayedTreePaths,
      gitStatus: treeGitStatus,
      files: treeFiles,
      comments: diffComments,
      onSelect: handleTreeSelect,
    });
    treeInstance = mounted.tree;

    return {
      destroy() {
        mounted.destroy();
        treeInstance = null;
      },
    };
  }

  $effect(() => {
    if (!treeInstance) return;
    treeInstance.resetPaths(displayedTreePaths);
  });

  $effect(() => {
    if (!treeInstance) return;
    treeInstance.setGitStatus(treeGitStatus);
  });

</script>

{#if fileActions && openRoute && fileActions.serverId === editorServerId && fileActions.cwd === fileOpenRoot}
  <ContextMenu.Root onOpenChange={(open) => { if (!open) fileActions = null; }}>
    <ContextMenu.PointTrigger x={fileActions.x} y={fileActions.y} />
    <ContextMenu.Content class="min-w-44" onCloseAutoFocus={(event) => event.preventDefault()}>
      <FileOpenMenuItems route={openRoute} path={fileActions.absolutePath} onSelect={selectFileAction} />
    </ContextMenu.Content>
  </ContextMenu.Root>
{/if}

<div
  class="relative flex h-full flex-col diff-panel-selectable"
  class:diff-panel-bordered={bordered && !embedded}
  style="background:var(--solus-container-bg)"
  bind:clientWidth={panelWidth}
  role="region"
  aria-label="Diff panel"
  data-slot="diff-panel"
  data-testid="diff-panel"
>
  <div class="sr-only" aria-live="polite" aria-atomic="true">
    {diffLoadedAnnouncement}
  </div>
  {#if usesReviewBand}
    <ReviewPanelHeader
      {view}
      {viewTabs}
      branchLabel={reviewBranchLabel}
      branchTitle={displayedBranchContext ?? reviewBranchLabel}
      additions={headerStats?.additions ?? 0}
      deletions={headerStats?.deletions ?? 0}
      changedFiles={reviewChangedFiles}
      selectedKinds={selectedKinds}
      onSelectKinds={view === "diff" ? selectKinds : undefined}
      baseLabel={targetBranch}
      {reviewScope}
      onSelectScope={onSelectScope ? selectHostScope : undefined}
      {repositories}
      {repository}
      {onSelectRepository}
      turns={patchOverride === null ? turns : []}
      {selectedTurnIndex}
      diffStyle={effectiveDiffStyle}
      onSetStyle={(style) => diffViewPreferences.setDiffStyle(style)}
      tokenHighlight={diffViewPreferences.tokenHighlight}
      onToggleTokenHighlight={() => diffViewPreferences.toggleTokenHighlight()}
      {allCollapsed}
      onToggleCollapseAll={toggleCollapseAll}
      {treeCollapsed}
      onToggleTree={toggleTreeCollapsed}
      onRefresh={() => void handleManualRefresh()}
      refreshing={manualRefreshing}
      {guide}
      onOpenFile={(path) => void openFileFromMap(toTreeDisplayPath(path))}
      commentsCount={sessionComments.length + navigableThreads.length}
      commentsOpen={commentsPopoverOpen}
      onToggleComments={() => (commentsPopoverOpen = !commentsPopoverOpen)}
      commentsAnchorRef={(el) => (commentsAnchorEl = el)}
      {onToggleMaximize}
      {maximized}
      {onClose}
    />
  {:else}
  <DiffToolbar
    {isWorktree}
    {worktreeBranch}
    {targetBranch}
    fallbackBranch={checkoutGit(sess?.run)?.branch ?? null}
    {headerStats}
    changedFiles={reviewChangedFiles}
    {selectedKinds}
    onSelectKinds={view === "diff" ? selectKinds : undefined}
    onOpenFile={(path) => void openFileFromMap(toTreeDisplayPath(path))}
    diffStyle={effectiveDiffStyle}
    onSetStyle={(style) => diffViewPreferences.setDiffStyle(style)}
    tokenHighlight={diffViewPreferences.tokenHighlight}
    onToggleTokenHighlight={() => diffViewPreferences.toggleTokenHighlight()}
    {allCollapsed}
    onToggleCollapseAll={toggleCollapseAll}
    filesCount={treeFiles.length}
    {treeCollapsed}
    onToggleTree={toggleTreeCollapsed}
    onRefresh={() => void handleManualRefresh()}
    refreshing={manualRefreshing}
    onOpenFiles={() => (mobileTreeOpen = true)}
    commentsCount={diffComments.length + navigableThreads.length}
    commentsOpen={commentsPopoverOpen}
    onToggleComments={() => (commentsPopoverOpen = !commentsPopoverOpen)}
    commentsAnchorRef={(el) => (commentsAnchorEl = el)}
    turns={patchOverride === null && !embedded ? turns : []}
    {selectedTurnIndex}
    onTurnSelect={handleTurnSelect}
    onStepTurn={cycleTurn}
    turnRunning={sess?.status === "running" || sess?.status === "connecting"}
    mode={isWorkingTreeScope ? "working-tree" : "session"}
    {hasHostHeaderRow}
    {commitSha}
    {onClearCommitScope}
    {view}
    {viewTabs}
    viewedStatus={viewedFiles ? viewedFilesStatus(viewedFiles, treePaths) : null}
  />
  {/if}

  {#if hasMountedGuide}
    <div
      class="flex min-h-0 flex-1 flex-col"
      class:panel-view-hidden={view !== "guide"}
    >
      {@render guideView?.(treeFiles)}
    </div>
  {/if}
  {#if hasMountedLens}
    <div
      class="flex min-h-0 flex-1 flex-col"
      class:panel-view-hidden={view !== "lens"}
    >
      {@render lensView?.()}
    </div>
  {/if}

  <div
    class="flex min-h-0 flex-1 flex-col"
    class:panel-view-hidden={view === "guide" || view === "lens"}
  >
  {#if showLoading}
    <DiffLoadingSkeleton variant={view === "map" ? "map" : "diff"} {stacked} />
  {:else if diffState.loading}
    <div class="flex-1 min-h-0"></div>
  {:else if loadError}
    <DiffErrorState
      title="Couldn't load the diff"
      message={loadError}
      onRetry={startLoad}
      {stacked}
    />
  {:else if treeFiles.length === 0 && selectedKinds !== null && allFiles.length > 0}
    <div class="flex flex-1 flex-col items-center justify-center gap-3 text-workspace-chrome text-(--solus-text-tertiary)">
      <p>No files match this filter.</p>
      <button type="button" class="cursor-pointer rounded-md px-3 py-2 text-foreground hover:bg-(--wash-1) focus-visible:outline-2" onclick={() => selectKinds(null)}>Show all files</button>
    </div>
  {:else if treeFiles.length === 0}
    <DiffEmptyState
      {selectedTurnIndex}
      {isWorkingTreeScope}
      {isWorktree}
      {targetBranch}
      onClose={embedded ? undefined : onClose}
      title={emptyState?.title}
      description={emptyState?.description}
      {stacked}
    />
  {:else}
    {#if hasMountedMap}
      <div
        class="min-h-0 flex-1"
        class:panel-view-hidden={view !== "map"}
      >
        {@render mapView?.(treeFiles)}
      </div>
    {/if}
    <div
      class="flex min-h-0 flex-1 flex-col"
      class:panel-view-hidden={view !== "diff"}
    >
    <DiffResizableContent
      {panelWidth}
      {treeCollapsed}
      {mountFileTree}
      onToggleTree={toggleTreeCollapsed}
    >
        <div class="relative flex h-full min-h-0 min-w-0">
        {#if findOpen}
          <div class="absolute top-2 right-3 z-20">
            <FindBar
              bind:this={findBarRef}
              query={findQuery}
              current={findMatches.length === 0 ? 0 : findIndex + 1}
              total={findMatches.length}
              placeholder="Find in diff"
              ariaLabel="Find in diff"
              debounceMs={120}
              minQueryLength={2}
              onQueryChange={(v) => {
                findQuery = v;
                findIndex = 0;
                void revealFirstMatch();
              }}
              onNext={() => findNav(1)}
              onPrev={() => findNav(-1)}
              onClose={closeFind}
            />
          </div>
        {/if}
        <DiffStream
          {panelWidth}
          bind:this={streamRef}
          fileDiffs={orderedFiles}
          loadDiffFiles={patchOverride === null ? diffState.loadDiffFiles : patchOverrideFileLoader}
          isBinaryFile={(path) => diffState.isBinaryFile(path)}
          {workingTreePreview}
          isDark={theme.isDark}
          diffStyle={effectiveDiffStyle}
          tokenHighlight={diffViewPreferences.tokenHighlight}
          comments={diffComments}
          commentsSendWith={hasExternalCommentStore ? "review" : "message"}
          {commentingDisabled}
          {reviewThreads}
          {onThreadReply}
          {onThreadResolve}
          onDraftSave={handleSaveComment}
          onDraftCancel={handleCancelComment}
          onDraftValueChange={(v) => {
            draft.value = v;
            updateDiffCommentDraftValue(sess, v);
          }}
          {canOpenFileActions}
          onFileActions={showFileActions}
          {canOpenConfiguredEditor}
          onOpenInEditor={(path) => { if (theme.defaultEditor) runFileAction({ editorId: theme.defaultEditor }, path); }}
          onSaveAsWork={saveFileAsWork}
          onLineRange={handleStreamLineRange}
          onLineSelect={handleStreamLineRange}
          onLineClearSelect={handleLineClearSelect}
          onEditComment={handleEditComment}
          onDeleteComment={handleDeleteComment}
          onSymbolHit={handleSymbolHit}
          symbolAvailability={availabilityOfSymbol}
          {viewedFiles}
        />
        </div>
    </DiffResizableContent>
    </div>
  {/if}
  </div>

  <DiffCommentsPopover
    open={commentsPopoverOpen}
    comments={sessionComments}
    threads={navigableThreads}
    anchor={commentsAnchorEl}
    onClose={() => (commentsPopoverOpen = false)}
    onNavigate={navigateToComment}
    onNavigateThread={navigateToThread}
  />

  <CodeIntelPopover
    lookup={symbolLookup}
    onNavigate={openSymbolLocation}
    onClose={() => (symbolLookup = null)}
  />

  {#if !hasExternalCommentStore}
    <div class="contents" class:panel-view-hidden={view === "map" || view === "lens"}>
      <DiffActionBar
        {tabId}
        pendingInlineDraft={pendingFormHasContent}
        filePath={draft.filePath && sessionPathOfDiffFile(repository, repositories, draft.filePath)}
        diffText={diffState.patch}
        {branchContext}
        feedbackToNewSession={startsNewFeedbackSession}
        {feedbackSessionTarget}
        onSubmitted={onClose}
        beforeSend={handleBeforeSend}
      />
    </div>
  {/if}

  {#if mobileTreeOpen && stacked}
    <DiffMobileFileSheet
      files={orderedFiles}
      onClose={() => (mobileTreeOpen = false)}
      onSelect={handleMobileFileSelect}
    />
  {/if}
</div>

<style>
  .panel-view-hidden {
    display: none !important;
  }

  :global(.diff-panel-bordered) {
    border-left: 0.0625rem solid
      color-mix(in srgb, var(--solus-container-border) 45%, transparent);
  }
  @media (max-width: 767px) {
    :global(.diff-panel-bordered) {
      border-left: none;
    }
  }
</style>
