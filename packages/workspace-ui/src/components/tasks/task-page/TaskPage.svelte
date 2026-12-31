<script lang="ts">
  import { tick, untrack } from "svelte";
  import {
    getClientShellContext,
    getSurfaceContext,
    getPullRequestsContext,
    issueSourcesStore,
    accountStore,
  } from "../../../contexts";
  import { organizationSelection } from "../../../contexts/connections/organization-selection.store.svelte";
  import { commentDraftKey } from "../../../contexts/tasks/comment-drafts";
  import { localApi } from "@solus/client-core/local-api";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";
  import { githubRepositoryOfUrl } from "@solus/contracts/github-media";
  import { mergeTaskComments, TaskDataStore, type TaskProviderState } from "@solus/client-core/task-data";
  import type { IssueCommentInput } from "@solus/contracts/task-types";
  import type { TaskExternalIssue } from "@solus/contracts/task-data";
  import { setMarkdownImageContext } from "../../conversation/lib/markdown-image";
  import {
    useKeybinding,
    useScope,
  } from "../../../lib/keybindings/use-keybinding.svelte";
  import { paneActions } from "../../ui/lib/pane-actions.svelte";
  import type { RouteSurfaceProps } from "../../ui/lib/pane-surface";
  import {
    DEFAULT_TASK_SORT,
    PROVIDER_NAMES,
    sortTasks,
    taskPlacementLabels,
    taskRef,
  } from "../lib/tasks-api";
  import {
    isTaskRailFolded,
    taskFieldLocks,
  } from "./lib/task-page";
  import { taskMoveGroups } from "./lib/task-move";
  import { createTaskPageCommands, toastTaskError } from "./lib/task-page-commands";
  import { taskPrRows } from "./lib/task-prs";
  import { TaskPageReactions, taskReactions } from "./lib/task-reactions.svelte";
  import { provideReactionWrites } from "../../prs/lib/pr-reactions.svelte";
  import { parseIssueKey } from "@solus/contracts/task-sources";
  import { presenceStore } from "../../../contexts/presence/presence.store.svelte";
  import TaskActivityFeed from "./TaskActivityFeed.svelte";
  import TaskBottomBar from "./TaskBottomBar.svelte";
  import TaskPrList from "./TaskPrList.svelte";
  import TaskChromeBar from "./TaskChromeBar.svelte";
  import TaskRecordBar from "./TaskRecordBar.svelte";
  import TaskFacts from "./TaskFacts.svelte";
  import TaskHeader from "./TaskHeader.svelte";
  import TaskProviderDetails from "./TaskProviderDetails.svelte";
  import TaskLinkPicker from "./TaskLinkPicker.svelte";
  import TaskLinkedTable from "./TaskLinkedTable.svelte";
  import TaskPinnedArtifact from "./TaskPinnedArtifact.svelte";
  import TaskPageNotices from "./TaskPageNotices.svelte";
  import TaskPageSkeleton from "./TaskPageSkeleton.svelte";
  import ContentSkeleton from "../../ui/ContentSkeleton.svelte";
  import TaskSessionsList from "./TaskSessionsList.svelte";
  import TaskSidebar from "./TaskSidebar.svelte";
  import { publishCopyTarget } from "../../ui/lib/pane-copy-target.svelte";
  import TaskTabStrip from "./TaskTabStrip.svelte";
  import type { TaskTabId } from "./lib/task-tabs";
  import { isStackedPane, observePaneWidth } from "../../../lib/pane-width";

  interface Props extends Omit<RouteSurfaceProps<"task">, "paneId"> {
    paneId?: RouteSurfaceProps<"task">["paneId"];
    embedded?: boolean;
    onRequestClose?: () => void;
    onRequestPrevious?: (() => void) | null;
    onRequestNext?: (() => void) | null;
    onOpenRoute?: () => void;
    onOpenSession?: (sessionId: string) => void;
    externalIssue?: TaskExternalIssue;
    externalHostId?: string;
    onRefreshExternalIssue?: () => Promise<void>;
  }

  let {
    params,
    paneId,
    surfaceVisible = true,
    embedded = false,
    onRequestClose,
    onRequestPrevious,
    onRequestNext,
    onOpenRoute,
    onOpenSession,
    externalIssue,
    externalHostId,
    onRefreshExternalIssue,
  }: Props = $props();

  const session = getSurfaceContext();
  const pullRequests = getPullRequestsContext();
  const shell = getClientShellContext();
  const store = session.issuesStore;
  const outbox = session.outboxStore;
  const pane = paneActions(() => paneId);

  const taskId = $derived(params.taskId);
  const externalTaskData = $derived.by(() => {
    const hostId = externalHostId;
    return hostId ? new TaskDataStore(taskId, () => serverConnections.apiFor(hostId)) : undefined;
  });
  const undeliveredWrites = $derived(!externalIssue && taskId ? outbox.undeliveredWritesOf(taskId) : []);
  const storedTask = $derived(externalIssue ? null : store.peek(taskId));
  const task = $derived(externalIssue?.details.task ?? storedTask);
  const taskData = $derived(externalTaskData ?? storedTask?.data);
  publishCopyTarget(() => surfaceVisible && (!task || task.url)
    ? { label: "Issue link", value: task?.url ?? null }
    : null);
  let providerState = $state.raw<TaskProviderState | null>(null);
  const bundledInspection = $derived(externalIssue?.inspection);
  const providerInspection = $derived(providerState?.value ?? bundledInspection);
  const providerPending = $derived(providerState?.pending ||
    (!!taskData && task?.kind === "issue" && !providerInspection && !providerState?.error));
  $effect(() => {
    const data = taskData;
    providerState = data?.current.provider ?? null;
    return data?.subscribe(() => { providerState = data.current.provider; });
  });
  const details = $derived(externalIssue?.details ?? store.get(taskId).details);
  const comments = $derived(providerInspection?.comments?.length
    ? mergeTaskComments(details?.comments ?? [], providerInspection.comments)
    : details?.comments ?? []);
  const providerFacts = $derived(providerInspection ?? details?.providerMetadata);
  const issueId = $derived((task && parseIssueKey(task.id)?.id) ?? "");
  const viewerCanReact = $derived(
    !externalIssue && !!taskData &&
      (providerInspection?.capabilities.reactions ?? !!details?.providerMetadata),
  );
  provideReactionWrites(new TaskPageReactions(() => ({
    data: externalIssue ? undefined : taskData,
    issueId,
  })));
  function reactionsOf(targetId: string | undefined) {
    return providerFacts && targetId
      ? taskReactions(providerFacts.reactions, targetId, viewerCanReact)
      : undefined;
  }
  const links = $derived(externalIssue ? [] : (details?.links ?? []));
  const linkedWorkIds = $derived(
    links.filter((link) => link.kind === "work").map((link) => link.targetKey),
  );
  const pinnedArtifact = $derived(
    links.find(
      (link) => link.kind === "work" && link.pinned === true && link.liveStatus === "artifact",
    ) ?? null,
  );
  const sessions = $derived(externalIssue ? [] : store.get(taskId).sessions);
  $effect(() => {
    if (surfaceVisible && detailsSettled && sessions.length) void store.repairWorkerTitles(taskId, sessions);
  });

  const taskServerId = $derived(externalIssue ? null : store.get(taskId).serverId);
  const draftKey = $derived.by(() => {
    if (!task || !taskServerId) return null;
    const account = accountStore.state;
    return commentDraftKey(
      serverConnections.resolveId(taskServerId), task.id, organizationSelection.activeOrganizationId,
      account.kind === "signed-in" ? [account.consoleUrl, account.identity.sub] : [],
    );
  });
  const projectCwd = $derived(
    externalIssue ? undefined : (session.projectRootOfTask(taskId) ?? session.tasksProjectCwd ?? undefined),
  );

  $effect(() => {
    const link = pinnedArtifact;
    if (!link || !surfaceVisible) return;
    void session.worksStore.ensureContent(link.targetKey, "task-pinned-artifact");
  });

  setMarkdownImageContext({
    cwd: () => projectCwd,
    serverId: () => taskServerId ?? externalHostId ?? LOCAL_SERVER_ID,
    ctx: () => projectCwd ? session.ctxForDirectory(projectCwd) : undefined,
    api: () => taskServerId ? serverConnections.apiFor(taskServerId) : undefined,
    repository: () => task?.url ? githubRepositoryOfUrl(task.url) : undefined,
  });

  const commands = createTaskPageCommands({
    session,
    shell,
    taskId: () => taskId,
    projectCwd: () => projectCwd,
    onOpenSession: () => onOpenSession,
    onClose: () => (onRequestClose ? onRequestClose() : pane.close()),
  });

  const prs = pullRequests.projects;
  const canStartSession = $derived(!!session.workspace);
  $effect(() => {
    const workIds = linkedWorkIds;
    if (!surfaceVisible || workIds.length === 0) return;
    void session.worksStore.loadAll();
  });
  const prRows = $derived(
    taskPrRows(
      links,
      (link) => prs.linkedPr(taskServerId, link, projectCwd ?? null),
    ),
  );
  $effect(() => {
    const serverId = taskServerId;
    const root = projectCwd;
    if (!serverId || !surfaceVisible) return;
    const linked = [...links, ...store.get(taskId).prLinks];
    return untrack(() => prs.wantLinkedPrs(
      serverConnections.apiFor(serverId), serverId,
      session.ctxForEnvironment(root ?? "~", null), linked,
    ));
  });

  const locks = $derived(externalIssue ? taskFieldLocks(externalIssue.details.task, true) : storedTask ? taskFieldLocks(storedTask) : null);
  const placements = $derived(task ? taskPlacementLabels(task, issueSourcesStore.sourceByKey) : []);
  const moveGroups = $derived(task && !externalIssue ? taskMoveGroups(task, issueSourcesStore.sourceByKey, details?.statusOptions) : []);
  const assigneeTarget = $derived({ issueId: taskId });
  const labelCandidates = $derived(store.knownLabels);

  let picking = $state(false);
  let refreshing = $state(false);
  let scrollViewport = $state<HTMLElement | null>(null);

  let loadedId = $state<string | null>(null);
  let loadingTaskId = $state<string | null>(null);
  $effect(() => {
    const id = taskId;
    if (!id || !surfaceVisible || externalIssue) {
      loadedId = null;
      return;
    }
    const stopWatching = store.get(id).watchDetails();
    if (id !== loadedId) {
      loadedId = id;
      loadingTaskId = id;
      void store.ensureLoaded().catch(() => {});
      if (untrack(() => issueSourcesStore.sourceByKey.size === 0)) {
        void issueSourcesStore.load().catch(() => {});
      }
      void store
        .get(id)
        .loadDetails()
        .catch((err) => toastTaskError("open issue", err))
        .finally(() => {
          if (loadingTaskId === id) loadingTaskId = null;
        });
    }
    return stopWatching;
  });
  const detailsSettled = $derived(loadedId === taskId && loadingTaskId !== taskId);
  $effect(() => {
    if (surfaceVisible && task?.kind === "issue" && !bundledInspection &&
        (task.providerId !== "github" || externalIssue || detailsSettled)) {
      void taskData?.loadProvider(untrack(() => details?.providerMetadata));
    }
  });

  const bodyState = $derived(
    externalIssue || storedTask?.hasBody ? "ready" : detailsSettled && !refreshing ? "failed" : "loading",
  );

  const siblings = $derived(
    externalIssue ? [] : sortTasks(store.tasks, DEFAULT_TASK_SORT),
  );
  const position = $derived(siblings.findIndex((t) => t.id === taskId));
  const previous = $derived(position > 0 ? siblings[position - 1] : null);
  const next = $derived(
    position >= 0 && position < siblings.length - 1
      ? siblings[position + 1]
      : null,
  );

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      if (externalIssue) {
        await onRefreshExternalIssue?.();
      } else {
        await commands.refresh();
        if (task?.kind === "issue") void taskData?.loadProvider(details?.providerMetadata);
      }
    } finally {
      refreshing = false;
    }
  }


  async function comment(input: IssueCommentInput) {
    const submittedDraftKey = draftKey;
    await commands.comment(input);
    await tick();
    if (draftKey === submittedDraftKey) scrollViewport?.scrollTo({ top: scrollViewport.scrollHeight });
  }

  const searchAssignees = $derived(
    task?.providerId === "jira" && !externalIssue
      ? (query: string) => store.searchAssignees(taskId, query)
      : undefined,
  );

  function openAssigneeMenu(): void {
    void store.loadAssigneeCandidates(assigneeTarget).catch(() => {});
  }

  let rootEl = $state<HTMLDivElement | null>(null);
  let paneWidth = $state(0);
  $effect(() => {
    if (!rootEl) return;
    return observePaneWidth(rootEl, (width) => (paneWidth = width));
  });
  const stacked = $derived(isStackedPane(paneWidth));

  const railFolded = $derived(isTaskRailFolded(paneWidth));

  let tab = $state<TaskTabId>("overview");
  const tabCounts = $derived({
    linked: links.length + prRows.length,
    sessions: sessions.length,
    activity: comments.length + (details?.activity?.length ?? 0) + (providerInspection?.events.length ?? 0),
  });

  const hiddenTab = (id: TaskTabId) => stacked && tab !== id;

  let activityMountedFor = $state<string | null>(null);
  const activityVisible = $derived(surfaceVisible && paneWidth > 0 && !hiddenTab("activity"));
  $effect(() => {
    if (activityVisible) activityMountedFor = taskId;
  });

  const openPicker = session.workspace ? () => (picking = true) : null;

  useScope("tasks", { active: () => !embedded });
  useKeybinding("tasks.close", () => pane.close(), {
    enabled: () => !embedded,
  });
</script>

{#snippet facts()}
  {#if task && locks}
    <TaskFacts
      {task}
      {locks}
      {placements}
      labelCandidates={externalIssue ? [] : labelCandidates}
      assigneeCandidates={externalIssue ? [] : store.assigneeCandidates(assigneeTarget)}
      assigneeCandidatesLoading={!externalIssue && store.assigneeCandidatesLoading(assigneeTarget)}
      assigneeCandidatesError={externalIssue ? null : store.assigneeCandidatesError(assigneeTarget)}
      onSave={commands.save}
      onOpenExternal={(url) => void localApi.openExternal(url)}
      onOpenAssigneeMenu={openAssigneeMenu}
      onSearchAssignees={searchAssignees}
    />
  {/if}
{/snippet}

{#snippet bottomBar()}
  {#if task && draftKey}
    {#key draftKey}
      <TaskBottomBar
        {stacked}
        {tab}
        {draftKey}
        providerName={PROVIDER_NAMES[task.providerId]}
        taskRef={taskRef(task)}
        onComment={comment}
        commentAudiences={details?.commentAudiences === true}
        canComment={task.providerId !== "jira" || details?.commentAudiences !== undefined}
        onStartSession={canStartSession ? commands.startSession : null}
        onOpenPicker={openPicker}
      />
    {/key}
  {/if}
{/snippet}

<div
  bind:this={rootEl}
  class="@container relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-chrome-dense"
  role="dialog"
  aria-label="Issue"
  tabindex="-1"
>
  {#if !task && (taskId !== loadedId || loadingTaskId === taskId || !store.loaded)}
    <TaskPageSkeleton />
  {:else if task && locks}
    {@const chromePrevious = embedded
      ? onRequestPrevious
      : previous
        ? () => session.goToTask(previous.id, "click")
        : null}
    {@const chromeNext = embedded
      ? onRequestNext
      : next
        ? () => session.goToTask(next.id, "click")
        : null}
    {@const chromeOpenSource = task.url
      ? () => void localApi.openExternal(task.url!)
      : null}
    {@const chromeOpenList = onRequestClose ?? (() => session.openTasks("click"))}
    {@const chromeCopyLink = task.url ? () => void commands.copyLink(task.url) : null}
    {@const chromeDelete = storedTask?.canDelete ? commands.deleteDraft : null}
    {@const sessionLink = externalIssue ? null : commands.sessionLink()}
    {#if stacked}
      <TaskRecordBar
        {task}
        {refreshing}
        onRefresh={() => void refresh()}
        onPrevious={chromePrevious}
        onNext={chromeNext}
        onOpenSource={chromeOpenSource}
        onOpenPage={embedded ? onOpenRoute : undefined}
        onCopyLink={chromeCopyLink}
        onDelete={chromeDelete}
        {sessionLink}
        onOpenList={chromeOpenList}
      />
    {:else}
      <TaskChromeBar
        {task}
        {refreshing}
        onRefresh={() => void refresh()}
        onPrevious={chromePrevious}
        onNext={chromeNext}
        onOpenSource={chromeOpenSource}
        onOpenPage={embedded ? onOpenRoute : undefined}
        onCopyLink={chromeCopyLink}
        onDelete={chromeDelete}
        {sessionLink}
        onOpenList={chromeOpenList}
        onClose={onRequestClose ?? (() => pane.close())}
      />
    {/if}

    {#if stacked}
      <div class="shrink-0 border-b border-[var(--hairline)] px-[14px]">
        <TaskTabStrip {tab} counts={tabCounts} readOnly={!!externalIssue} onSelect={(next) => (tab = next)} />
      </div>
    {/if}

    <div
      bind:this={scrollViewport}
      class="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:w-0"
    >
      <TaskPageNotices
        fromCache={details?.fromCache === true}
        {refreshing}
        onRefresh={() => void refresh()}
        {undeliveredWrites}
        onDismissFailed={() => void outbox.dismissFailedWritesOf(taskId).catch((error) => toastTaskError("dismiss the updates", error))}
      />
      <div
        class="mx-auto flex w-full max-w-[1420px] items-start gap-[34px] px-[52px] pt-3 @max-[60rem]:px-6 @max-[42rem]:px-4"
      >
        <div class="flex min-w-0 flex-1 flex-col">
          <div class="flex flex-col" class:hidden={hiddenTab("overview")}>
            {#if externalIssue}
              <p class="mb-2 text-xs text-muted-foreground">Read-only issue</p>
            {/if}
            <TaskHeader
              {task}
              {locks}
              {bodyState}
              onReloadBody={() => void refresh()}
              onSaveTitle={(title) => commands.save({ title })}
              onSaveBody={(body) => commands.save({ body })}
              {moveGroups}
              onMove={(target) => void commands.move(target)}
              onSavePriority={(priority) => void commands.save({ priority })}
              facts={railFolded ? facts : undefined}
            />

            <TaskProviderDetails
              {task}
              reactions={reactionsOf(issueId)}
              value={providerInspection}
              metadata={details?.providerMetadata}
              onOpenExternal={(url) => void localApi.openExternal(url)}
            />

            {#if prRows.length}
              <TaskPrList
                rows={prRows}
                {stacked}
                onOpen={commands.openLink}
                onOpenExternal={(url) => void localApi.openExternal(url)}
                onUnlink={commands.removeLink}
                onAdd={openPicker}
              />
            {/if}
          </div>

          {#if details || detailsSettled}
          {#if !externalIssue}
          <div class="flex flex-col" class:hidden={hiddenTab("linked")}>
          {#if pinnedArtifact}
            <TaskPinnedArtifact
              link={pinnedArtifact}
              html={session.worksStore.savedWork(pinnedArtifact.targetKey)?.content || null}
              enabled={surfaceVisible}
              onOpen={commands.openLink}
              onUnpin={(link) => void commands.pinArtifact(link, false)}
            />
          {/if}
          <TaskLinkedTable
            {links}
            {stacked}
            onOpen={commands.openLink}
            onUnlink={commands.removeLink}
            onAdd={openPicker}
            artifactHtml={(link) => session.worksStore.savedWork(link.targetKey)?.content || null}
            onExpandArtifact={(link) =>
              void session.worksStore.ensureContent(link.targetKey, "task-artifact-preview")}
            previewsEnabled={surfaceVisible}
            onAttachArtifact={commands.attachArtifact}
            attachLabel={`Send to ${PROVIDER_NAMES[task.providerId]}`}
            onPin={(link, pinned) => void commands.pinArtifact(link, pinned)}
          />
          </div>

          <div class="flex flex-col" class:hidden={hiddenTab("sessions")}>
            <TaskSessionsList
              {sessions}
              {stacked}
              taskTitle={task.title}
              onOpen={commands.openSession}
              onOpenSplit={shell.hasCompanionPanes ? commands.openSessionSplit : null}
              onStop={commands.stopSession}
              onUnlink={commands.unlinkSession}
              onNewSession={canStartSession ? commands.startSession : null}
            />
          </div>
          {/if}

          <div class="flex flex-col" class:hidden={hiddenTab("activity")}>
            {#if activityVisible || activityMountedFor === taskId}
              {#key taskId}
              <TaskActivityFeed
                {stacked}
                {comments}
                activity={details?.activity ?? []}
                providerEvents={providerInspection?.events}
                {providerPending}
                providerError={providerState?.error}
                providerLoadingMore={providerState?.loadingMore}
                onOpenExternal={(url) => void localApi.openExternal(url)}
                onRetryProvider={taskData ? () => void taskData?.loadProvider(details?.providerMetadata) : undefined}
                onLoadOlderProvider={!bundledInspection && providerInspection?.historyCursor
                  ? () => void taskData?.loadOlderHistory()
                  : undefined}
                {links}
                enabled={surfaceVisible && !hiddenTab("activity")}
                {sessions}
                onOpenSession={externalIssue ? undefined : (sessionId) => void commands.openSession(sessionId)}
                currentUserId={taskServerId ? presenceStore.currentUserId(taskServerId) : null}
                providerName={PROVIDER_NAMES[task.providerId]}
                onRetry={externalIssue ? undefined : commands.retryComment}
                onDiscard={externalIssue ? undefined : commands.discardComment}
                commentReactions={(comment) => reactionsOf(comment.providerCommentId)}
              />
              {/key}
            {/if}
          </div>

          {#if !stacked}
            {@render bottomBar()}
          {/if}
          {:else}
            <ContentSkeleton label="Loading issue details" />
          {/if}
        </div>

        {#if !railFolded}
          <TaskSidebar
            {task}
            {locks}
            {placements}
            {moveGroups}
            labelCandidates={externalIssue ? [] : labelCandidates}
            assigneeCandidates={externalIssue ? [] : store.assigneeCandidates(assigneeTarget)}
            assigneeCandidatesLoading={!externalIssue && store.assigneeCandidatesLoading(assigneeTarget)}
            assigneeCandidatesError={externalIssue ? null : store.assigneeCandidatesError(assigneeTarget)}
            onMove={(target) => void commands.move(target)}
            onSave={commands.save}
            onOpenExternal={(url) => void localApi.openExternal(url)}
            onOpenAssigneeMenu={openAssigneeMenu}
            onSearchAssignees={searchAssignees}
          />
        {/if}
      </div>
    </div>

    {#if stacked && !externalIssue}
      <div class="shrink-0 px-4 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]">
        {@render bottomBar()}
      </div>
    {/if}
  {:else}
    <div class="flex flex-1 items-center justify-center text-muted-foreground">
      Solus cannot find this task on a connected host.
    </div>
  {/if}
</div>

{#if picking && session.workspace}
  <TaskLinkPicker
    {projectCwd}
    onPick={commands.addLink}
    onClose={() => (picking = false)}
  />
{/if}
