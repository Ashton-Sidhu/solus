<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { sortLinkedPullRequests } from "@solus/client-core/linked-pr-sort";
  import { repositoryKeyOf } from "@solus/contracts/repository-key";
  import LinkedPrSortOptions from "../session/LinkedPrSortOptions.svelte";
  import { linkedPrSortLabels } from "../session/lib/pull-requests-menu";
  import { pullRequestIdentityOf } from "@solus/contracts/session-pull-requests";
  import { canDriveSession, sessionComposerMode } from "../../contexts/sharing/resource-roles";
  import { localApi } from "@solus/client-core/local-api";
  import {
    ArrowDownUp,
    ArrowDownToLine as GitPullIcon,
    ChevronDown as CaretDownIcon,
    CloudUpload as CloudArrowUpIcon,
    GitCommitHorizontal as GitCommitIcon,
    Link as LinkIcon,
    Plus as PlusIcon,
    FileDiff as FileDiffIcon,
    Search as MagnifyingGlassIcon,
    Send as PaperPlaneTiltIcon,
    Trash2 as TrashIcon,
    CircleAlert as WarningCircleIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { GitPullRequestIcon } from "../ui/octicons";
  import {
    getSessionEnvironmentStore,
    getWorkspaceContext,
    getPullRequestsContext,
    getAgentContext,
    hosts,
  } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { gitActionsFor } from "../../lib/git-actions.svelte";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { requestInputFocus } from "../../lib/inputFocus";
  import {
    branchGuideIdentity,
    reviewGuideStore,
  } from "../review/review-guide.store.svelte";
  import { showBranchReviewGuide } from "../review/lib/branch-guide-tracker.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Skeleton } from "../ui/skeleton";
  import BranchRow from "./BranchRow.svelte";
  import MenuRow, {
    type ActionRowIcon,
    type ActionRowItem,
  } from "./MenuRow.svelte";
  import { checksPresentation, isFailing, orderedChecks } from "../prs/lib/checks";
  import {
    parseGitHubPullRequestUrl,
    type PullRequest,
  } from "@solus/contracts/providers";
  import { projectScopeOf, type GitAction } from "@solus/contracts/types";
  import { serverConnections } from "@solus/client-core/server-connections";
  import {
    gitPublishModel,
    isPullRequestRunning,
    type GitMenuStep,
  } from "./lib/git-action-selection";
  import { useGitSectionReads } from "./lib/git-section-reads.svelte";
  import { mergeConflictDraft } from "./lib/merge-conflict-draft";
  import { changesRow, filesText } from "./lib/changes-row";
  import {
    cardPullRequests,
    checksReads,
    type CardPullRequest,
  } from "./lib/card-pull-requests";
  import PanelRows from "./PanelRows.svelte";
  import GitSetupSection from "./GitSetupSection.svelte";
  import { GIT_ACTION_ROW_IDS, isPanelItemShown } from "./lib/panel-items";
  import { repositorySetupStore } from "../../contexts/git/repository-setup.store.svelte";
  import {
    sessionPrLink,
    sessionPullRequestsStore,
  } from "../../contexts/prs/session-pull-requests.store.svelte";
  import CommitComposer from "./commit-composer/CommitComposer.svelte";
  import {
    conversationPullRequestTask,
    withComposerTask,
    type PullRequestAgentTaskKind,
  } from "./lib/linked-pull-request-row";
  import LinkedPullRequestRows from "./LinkedPullRequestRows.svelte";
  import LinkedIssueRows from "./LinkedIssueRows.svelte";
  import type { SessionFolderPlace } from "../../contexts/git/session-environment.store.svelte";
  import PublishRepositoryDialog from "./publish-repository/PublishRepositoryDialog.svelte";

  interface Props {
    sourceId: string;
    active: boolean;
    hiddenItems: readonly string[];
    folder?: SessionFolderPlace | null;
    repositories: Snippet;
    onOpenChanges?: () => void;
  }
  let { sourceId, active, hiddenItems, folder = null, repositories, onOpenChanges }: Props = $props();

  const environmentStore = getSessionEnvironmentStore();
  const session = getWorkspaceContext();
  const pullRequests = getPullRequestsContext();
  const agentContext = getAgentContext();
  const prApi = $derived(session.apiFor(sourceId));
  const prServerId = $derived(serverConnections.serverIdForApi(prApi));
  const env = $derived(
    environmentStore.environmentIn(session.runFor(sourceId), folder),
  );
  const detailCwd = $derived(env.cwd);
  const detailServerId = $derived(prServerId);
  const status = $derived(env.status);
  const conflictedFiles = $derived(
    status?.uncommittedChanges.files.filter((file) => file.conflicted) ?? [],
  );
  const uncommittedFileCount = $derived(
    status?.uncommittedChanges.fileCount ?? 0,
  );
  const changes = $derived(changesRow(status));
  const actions = $derived(gitActionsFor(sourceId, session, environmentStore, pullRequests.projects, folder));
  let confirmingDiscard = $state(false);
  const isConfirmingDiscard = $derived(
    confirmingDiscard && uncommittedFileCount > 0,
  );
  let resolvingConflicts = $state(false);
  const conflictRow = $derived<ActionRowItem | null>(
    status?.uncommittedChanges.mergeInProgress || conflictedFiles.length > 0
      ? {
          key: "conflict",
          danger: true,
          label:
            conflictedFiles.length > 0
              ? `Resolve ${conflictedFiles.length} conflict${conflictedFiles.length === 1 ? "" : "s"} with agent`
              : "Resolve merge conflicts with agent",
          icon: WarningCircleIcon,
          phase: resolvingConflicts ? "loading" : "idle",
          disabled: resolvingConflicts,
        }
      : null,
  );

  const canGit = $derived(!!env.branch && (hosts.get(detailServerId)?.me.may("host.git.write") ?? true));
  const hasGitStatus = $derived(!!status);
  const sessionId = $derived(session.sessionFor(sourceId)?.id ?? null);
  const sessionServerId = $derived(session.serverIdFor(sourceId));
  const mayEditSession = $derived(!!sessionId && canDriveSession(sessionServerId, sessionId, "edit"));
  const checkoutPrUrl = $derived.by(() => {
    const result = actions.lastResult?.pullRequest;
    return status?.prUrl ?? (result && result.status !== "skipped" ? result.url : null);
  });
  const branchPullRequestDismissed = $derived(sessionPullRequestsStore.isDismissed(sessionId, checkoutPrUrl));
  const prUrl = $derived(branchPullRequestDismissed ? null : checkoutPrUrl);

  async function changePullRequestLink(url: string, linked: boolean) {
    if (!sessionId || !mayEditSession) return;
    const identity = pullRequestIdentityOf(url);
    if (!identity) return;
    try {
      if (linked) await sessionPullRequestsStore.link(sessionServerId, sessionId, url);
      else await sessionPullRequestsStore.unlink(sessionServerId, { sessionId, ...identity });
    } catch (error) {
      toasts.error(linked ? "Couldn't link pull request" : "Couldn't unlink pull request", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const model = $derived(
    gitPublishModel(status, {
      branchPullRequestDismissed,
      repository: repositorySetupStore.statusFor(detailServerId, env.cwd),
    }),
  );
  const primaryAction = $derived(model.pullRequest.primary);
  const MENU_STEP_ICON = {
    commit_with_options: GitCommitIcon,
    push: CloudArrowUpIcon,
    create_pull_request: GitPullRequestIcon,
  } satisfies Record<GitMenuStep["key"], ActionRowIcon>;
  const isCommitActionRunning = $derived(
    actions.running &&
      (actions.activeAction === "commit" ||
        actions.activeAction === "push" ||
        actions.activeAction === "commit_push" ||
        actions.activeAction === "commit_push_pull_request"),
  );
  const isPullRequestActionRunning = $derived(
    actions.running &&
      isPullRequestRunning(actions.activeAction, actions.activePhase),
  );
  const currentBranch = $derived(
    status === undefined ? env.branch : (status?.branch ?? null),
  );

  interface ActionDef extends ActionRowItem {
    caretAction?: {
      ariaLabel: string;
      icon?: ActionRowIcon;
      menu?: MenuKey;
      danger?: boolean;
      disabled?: boolean;
      run?: () => void;
    };
    run: () => void;
  }

  const commitPhase = $derived<ActionDef["phase"]>(
    isCommitActionRunning && !isPullRequestActionRunning
      ? "loading"
      : actions.lastResult?.commit.status === "created"
        ? "success"
        : actions.actionError
          ? "error"
          : "idle",
  );
  const prPhase = $derived<ActionDef["phase"]>(
    isPullRequestActionRunning
      ? "loading"
      : actions.lastResult?.pullRequest.status !== "skipped" &&
          actions.lastResult?.pullRequest !== undefined
        ? "success"
        : actions.actionError
          ? "error"
          : "idle",
  );

  function runPrimaryAction() {
    if (primaryAction.kind === "view") {
      openPrUrl(primaryAction.url);
      return;
    }
    if (primaryAction.kind === "publish") {
      repositorySetupStore.clearPublishResult(detailServerId, env.cwd);
      publishDialogOpen = true;
      return;
    }
    if (primaryAction.kind === "sync") {
      void actions.sync();
      return;
    }
    if (primaryAction.kind !== "run") return;
    void actions.run(primaryAction.action, {
      createFeatureBranch: primaryAction.createFeatureBranch,
    });
  }

  const remoteAction = $derived.by<ActionDef | null>(() => {
    if (primaryAction.kind === "publish") {
      return {
        key: "pull-requests",
        label: primaryAction.label,
        icon: CloudArrowUpIcon,
        phase: "idle",
        disabled: !canGit || actions.running,
        run: runPrimaryAction,
      };
    }
    if (activePr && prPhase === "idle" && primaryAction.kind !== "sync") return null;
    const syncing = primaryAction.kind === "sync" && actions.syncing;
    return {
      key: "pull-requests",
      label: isPullRequestActionRunning && actions.activeLabel
        ? actions.activeLabel
        : syncing ? "Syncing…" : primaryAction.label,
      icon: primaryAction.kind === "sync" ? GitPullIcon : GitPullRequestIcon,
      phase: syncing ? "loading" : prPhase,
      disabled: primaryAction.kind === "disabled" || actions.running || syncing ||
        (primaryAction.kind === "sync" && !canGit),
      tooltip: primaryAction.kind === "disabled" ? primaryAction.reason : undefined,
      run: runPrimaryAction,
      caretAction: { ariaLabel: "More pull request actions", menu: "pull-requests" },
    };
  });

  const actionDefs = $derived.by<ActionDef[]>(() => {
    const commitPrimary = model.commit.primary;
    const defs: ActionDef[] = [];
    if (
      model.commit.hasWork ||
      isCommitActionRunning ||
      commitPhase !== "idle"
    )
      defs.push({
        key: "commit",
        label:
          isCommitActionRunning && actions.activeLabel
            ? actions.activeLabel
            : actions.lastResult?.commit.status === "created"
              ? "Committed"
              : commitPrimary.label,
        icon: PaperPlaneTiltIcon,
        phase: commitPhase,
        hint: folder ? undefined : comboHint("orb.commit-push"),
        disabled: !canGit || actions.running || commitPrimary.kind !== "run",
        tooltip:
          commitPrimary.kind === "disabled" ? commitPrimary.reason : undefined,
        run: () => {
          if (commitPrimary.kind !== "run") return;
          void actions.run(commitPrimary.action);
        },
        caretAction: isCommitActionRunning && actions.canCancel
          ? {
              ariaLabel: actions.cancelling ? "Canceling push" : "Cancel push",
              icon: XIcon,
              disabled: actions.cancelling,
              run: () => void actions.cancel(),
            }
          : { ariaLabel: "More commit actions", menu: "commit" },
      });
    defs.push({
      key: "changes",
      label: "Changes",
      icon: FileDiffIcon,
      diffStat: changes.lines,
      badge: changes.fileCount && !changes.lines ? filesText(changes.fileCount) : undefined,
      phase: "idle",
      tooltip: changes.tooltip,
      disabled: !env.repoRoot,
      run: () => (onOpenChanges ? onOpenChanges() : openReviewView("diff")),
    });
    if (remoteAction) defs.push(remoteAction);
    defs.push({
      key: "discard",
      danger: true,
      label: isConfirmingDiscard
        ? `Discard ${uncommittedFileCount} change${uncommittedFileCount === 1 ? "" : "s"}?`
        : "Discard changes…",
      icon: TrashIcon,
      phase: actions.discarding ? "loading" : "idle",
      badge:
        !isConfirmingDiscard && uncommittedFileCount > 0
          ? String(uncommittedFileCount)
          : undefined,
      disabled: !canGit || uncommittedFileCount === 0 || actions.discarding,
      run: () => {
        if (isConfirmingDiscard) runDiscard();
        else confirmingDiscard = true;
      },
      caretAction: isConfirmingDiscard
        ? {
            ariaLabel: "Keep changes",
            icon: XIcon,
            run: () => (confirmingDiscard = false),
          }
        : undefined,
    });
    return defs.filter((def) => !def.disabled || def.phase !== "idle");
  });

  type MenuKey = "commit" | "pull-requests";
  let rowMenuOpen = $state(false);
  let openMenuKey = $state<MenuKey | null>(null);
  let openRowEl = $state<HTMLElement | null>(null);

  function toggleRowMenu(key: MenuKey, el: HTMLButtonElement) {
    if (rowMenuOpen && openMenuKey === key) {
      rowMenuOpen = false;
      return;
    }
    openMenuKey = key;
    const row = el.closest(".row-wrap");
    openRowEl = row instanceof HTMLElement ? row : null;
    rowMenuOpen = true;
    if (key === "pull-requests") void loadOpenPrs();
  }

  function closeRowMenu() {
    rowMenuOpen = false;
    requestInputFocus();
  }

  const prProjectScope = $derived(
    env.cwd
      ? projectScopeOf(
          session.ctxForEnvironment(env.cwd, env.checkout, sourceId).session,
        )
      : null,
  );
  const openPrs = $derived(
    (pullRequests.projects.at(prServerId, prProjectScope)?.openPrs ?? [])
      .filter((pr) => !sessionPullRequestsStore.isDismissed(sessionId, pr.url)),
  );
  async function loadOpenPrs() {
    if (!hasGitStatus || !env.cwd) return;
    const ctx = session.ctxForEnvironment(env.cwd, env.checkout, sourceId);
    await pullRequests.projects
      .get(prApi, prServerId, ctx)
      .query({ state: "open" })
      .catch(() => null);
  }

  const activePr = $derived.by(() => {
    const pr = pullRequests.projects.at(prServerId, prProjectScope)?.prForCheckout(prUrl);
    return pr?.state === "open" ? pr : null;
  });

  const sessionLinks = $derived(folder ? [] : sessionPullRequestsStore.linksFor(sessionId));
  const cardPrs = $derived(
    cardPullRequests({
      branchPr: activePr,
      links: sessionLinks,
      projectRepository: pullRequests.projects.at(prServerId, prProjectScope)?.repositoryKey,
      primaryRemoteUrl: repositorySetupStore.statusFor(detailServerId, env.cwd)?.primaryRemoteUrl,
      projectCtx: session.ctxForEnvironment(env.cwd, env.checkout, sourceId),
      prIn: (ctx, number) =>
        pullRequests.projects.at(prServerId, projectScopeOf(ctx.session))?.prFor(number) ?? null,
    }),
  );
  let otherPrsExpanded = $state(false);
  const showFirstPr = $derived(isPanelItemShown(hiddenItems, "git.pullRequest"));
  const hasOtherPrs = $derived(cardPrs.length > 1 && isPanelItemShown(hiddenItems, "git.otherPullRequests"));
  const visiblePrs = $derived(
    hasOtherPrs && otherPrsExpanded
      ? sortLinkedPullRequests(showFirstPr ? cardPrs : cardPrs.slice(1), sessionPullRequestsStore.sort, ({ pr }) => ({
          repository: repositoryKeyOf(pr.baseRepo), number: pr.number, pullRequest: pr,
        }))
      : { items: showFirstPr ? cardPrs.slice(0, 1) : [], canSort: false },
  );
  function watchFor(card: CardPullRequest) {
    return (
      sessionLinks.find(
        (link) => link.watch && `${link.repository}#${link.number}` === card.key,
      ) ?? null
    );
  }

  const conversationPrompt = $derived(
    session.sessionFor(sourceId)?.prompt ?? session.drafts.sessionDrafts.get(sourceId)?.prompt ?? null,
  );
  const canAddAgentTask = $derived(
    !!conversationPrompt && sessionComposerMode(sessionServerId, sessionId) !== "view",
  );

  function addPullRequestTask(card: CardPullRequest, kind: PullRequestAgentTaskKind) {
    if (!conversationPrompt || !canAddAgentTask) return;
    conversationPrompt.text = withComposerTask(
      conversationPrompt.text,
      conversationPullRequestTask({
        kind,
        pr: card.pr,
        checkout: { inRepository: card.otherRepository === null, branch: currentBranch, path: env.cwd },
        failingChecks: orderedChecks(card.pr.checks).filter(isFailing),
      }),
    );
    requestInputFocus({ tabId: sourceId });
  }

  function checksFor({ pr }: CardPullRequest) {
    return checksPresentation(pr.checks, pr.headSha, pr.checksLoadFailed);
  }

  $effect(() => {
    const url = prUrl;
    const branch = currentBranch;
    const cwd = env.cwd;
    void prProjectScope;
    if (!active || !url || !branch || !hasGitStatus || !cwd) return;
    const api = prApi;
    const serverId = prServerId;
    return untrack(() => {
      const ctx = session.ctxForEnvironment(cwd, env.checkout, sourceId);
      return pullRequests.projects.want(api, serverId, ctx, [{ kind: "branch", head: branch }]);
    });
  });

  const sessionLinkKeys = $derived(
    sessionLinks.map((link) => `${link.repository}#${link.number}`).join("\n"),
  );
  $effect(() => {
    void sessionLinkKeys;
    const cwd = env.cwd;
    if (!active || !sessionLinks.length || !cwd) return;
    const api = prApi;
    const serverId = prServerId;
    return untrack(() => {
      const ctx = session.ctxForEnvironment(cwd, env.checkout, sourceId);
      return pullRequests.projects.wantLinkedPrs(api, serverId, ctx, sessionLinks.map(sessionPrLink));
    });
  });

  let requestedChecksFor: string | null = null;
  $effect(() => {
    if (!active || !cardPrs.length) return;
    const key = JSON.stringify([prServerId, prProjectScope, cardPrs.map((card) => card.key)]);
    if (requestedChecksFor === key) return;
    requestedChecksFor = key;
    const api = prApi;
    const serverId = prServerId;
    const reads = checksReads(cardPrs);
    untrack(() => {
      for (const { ctx, numbers } of reads)
        void pullRequests.projects.get(api, serverId, ctx).loadChecks(numbers).catch(() => {});
    });
  });

  useGitSectionReads({
    get active() { return active; },
    get serverId() { return detailServerId; },
    get cwd() { return detailCwd; },
    get api() { return prApi; },
    environment: environmentStore,
    repository: repositorySetupStore,
  });

  function runDiscard() {
    confirmingDiscard = false;
    void actions.discard();
    requestInputFocus();
  }

  let commitComposerOpen = $state(false);
  let composerAction =
    $state<Extract<GitAction, "commit" | "commit_push">>("commit_push");

  function openCommitComposer(step: GitMenuStep) {
    if (step.action === "commit" || step.action === "commit_push")
      composerAction = step.action;
    commitComposerOpen = true;
  }

  function closeCommitComposer() {
    commitComposerOpen = false;
    requestInputFocus();
  }

  let publishDialogOpen = $state(false);

  function closePublishDialog() {
    publishDialogOpen = false;
    requestInputFocus();
  }

  async function copyPrLink(url: string) {
    try {
      if (navigator.clipboard?.writeText)
        await navigator.clipboard.writeText(url);
      toasts.success("Copied pull request link");
    } catch {
      toasts.error("Couldn't copy the link");
    }
    requestInputFocus();
  }

  function openPr(pr: PullRequest) {
    closeRowMenu();
    void session.prReview.openPullRequest(pr, {
      ctx: session.ctxForEnvironment(env.cwd, env.checkout, sourceId),
      serverId: prServerId,
    });
  }

  function openPrUrl(url: string) {
    const parsed = parseGitHubPullRequestUrl(url);
    if (!parsed) {
      void localApi.openExternal(url);
      return;
    }
    void session.prReview.openPullRequest(
      {
        number: parsed.number,
        url: parsed.url,
        expectedRepo: parsed.baseRepo,
      },
      {
        ctx: session.ctxForEnvironment(env.cwd, env.checkout, sourceId),
        serverId: prServerId,
        via: "click",
      },
    );
  }

  const reviewIdentity = $derived(branchGuideIdentity(env));
  const reviewStatus = $derived(
    reviewGuideStore.statusFor(session.serverIdFor(sourceId), reviewIdentity),
  );
  let lastReviewFailureAt = 0;

  $effect(() => {
    if (active && !folder) return showBranchReviewGuide(sourceId);
  });

  $effect(() => {
    if (
      folder ||
      reviewStatus?.status !== "failed" ||
      reviewStatus.updatedAt === lastReviewFailureAt
    )
      return;
    lastReviewFailureAt = reviewStatus.updatedAt;
    toasts.error(
      reviewStatus.error
        ? `Review stopped: ${reviewStatus.error}`
        : "Review stopped before a report was produced. Try again.",
    );
  });

  function openReviewView(view: "map" | "diff") {
    closeRowMenu();
    session.enterReview(sourceId, view);
  }

  async function resolveWithAgent() {
    if (resolvingConflicts) return;
    resolvingConflicts = true;
    try {
      const result = await environmentStore.refreshEnvironment(session, {
        sourceId,
        cwd: env.cwd ?? undefined,
        level: "details",
        force: true,
      });
      if (!result.ok) {
        toasts.error(result.error ?? "Couldn't refresh the Git environment.");
        requestInputFocus();
        return;
      }

      const currentEnvironment = environmentStore.environmentIn(
        session.runFor(sourceId),
        folder,
      );
      const prompt = mergeConflictDraft(currentEnvironment.status);
      if (!prompt) {
        toasts.info("Merge conflicts are already resolved");
        requestInputFocus();
        return;
      }

      openAgentDraft(prompt, currentEnvironment);
    } finally {
      resolvingConflicts = false;
    }
  }

  function openAgentDraft(prompt: string, environment = env) {
    const draft = session.drafts.openSessionDraft(
      {
        sourceId,
        gitContext: environment.checkout,
        via: "click",
      },
      environment.cwd ?? undefined,
    );
    draft.prompt.text = prompt;
    requestInputFocus({ tabId: draft.id });
  }
</script>

{#snippet menuItem(
  label: string,
  opts: {
    onclick: () => void;
    trail?: string;
    icon: ActionRowIcon;
    /** Inert but still hoverable: the primitive's `disabled` sets
     *  `pointer-events: none`, which would hide `title` — where the step's
     *  reason lives. */
    disabled?: boolean;
    title?: string;
  },
)}
  {@const RowIcon = opts.icon}
  <DropdownMenu.Item
    aria-disabled={opts.disabled || undefined}
    title={opts.title}
    class={opts.disabled ? "opacity-50" : undefined}
    onSelect={(event) => {
      if (opts.disabled) event.preventDefault();
      else opts.onclick();
    }}
  >
    <RowIcon />
    <span class="min-w-0 flex-1 truncate">{label}</span>
    {#if opts.trail}
      <DropdownMenu.Shortcut class="tabular-nums">{opts.trail}</DropdownMenu.Shortcut>
    {/if}
  </DropdownMenu.Item>
{/snippet}

<div class="menu-list">
  <PanelRows section="git" {hiddenItems}>
    {#snippet children(id)}
      {#if id === "git.repositories"}
        {@render repositories()}
      {:else if id === "git.branch"}
        <BranchRow {sourceId} {folder} />
      {:else if id === "git.conflicts" && conflictRow}
        <MenuRow item={conflictRow} onActivate={resolveWithAgent} />
      {:else if id === "git.pullRequest" || id === "git.otherPullRequests"}
        {@const primary = id === "git.pullRequest"}
        {#each visiblePrs.items.filter((_, index) => (showFirstPr && index === 0) === primary) as card (card.key)}
          <LinkedPullRequestRows
            pr={card.pr}
            ctx={card.ctx}
            otherRepository={card.otherRepository}
            watchedLink={watchFor(card)}
            serverId={prServerId}
            api={prApi}
            checks={checksFor(card)}
            {active}
            onUnlink={mayEditSession ? () => void changePullRequestLink(card.pr.url, false) : undefined}
            onMerged={() => void loadOpenPrs()}
            onAgentTask={canAddAgentTask ? (kind) => addPullRequestTask(card, kind) : null}
          />
        {/each}
        {#if !primary && hasOtherPrs}
          <div class="flex items-center px-0.5 text-chrome-dense text-(--solus-text-tertiary)">
            <button
              type="button"
              class="flex min-h-7 flex-1 cursor-pointer items-center gap-2 rounded-[0.4375rem] px-1.5 text-left hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) focus-visible:outline-2"
              aria-expanded={otherPrsExpanded}
              onclick={() => {
                otherPrsExpanded = !otherPrsExpanded;
                requestInputFocus();
              }}
              ><PlusIcon size={14} class={otherPrsExpanded ? "rotate-45" : ""} />{otherPrsExpanded
                ? "Show less"
                : `Show ${cardPrs.length - 1} more`}</button
            >
            {#if visiblePrs.canSort}
              <DropdownMenu.Root>
                <DropdownMenu.Trigger
                  class="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-11"
                  title={`Sort pull requests by ${linkedPrSortLabels[sessionPullRequestsStore.sort]}`}
                  aria-label="Sort pull requests"
                >
                  <ArrowDownUp size={16} aria-hidden="true" />
                </DropdownMenu.Trigger>
                <DropdownMenu.Content align="end" class="min-w-48 text-workspace-chrome">
                  <LinkedPrSortOptions />
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            {/if}
          </div>
        {/if}
      {:else if id === "git.issues" && !folder && sessionId}
        <LinkedIssueRows {sessionId} mayEdit={mayEditSession} />
      {:else if id === "git.setup"}
        <GitSetupSection {sourceId} {active} {folder} />
      {:else if status !== undefined || !env.repoRoot}
        {@const def = actionDefs.find((action) => GIT_ACTION_ROW_IDS.get(action.key) === id)}
        {#if def}
          <div class="row-wrap">
            {#if def.caretAction}
              {@const caret = def.caretAction}
              {@const CaretIcon = caret.icon ?? CaretDownIcon}
              {@const menuOpen =
                !!caret.menu && rowMenuOpen && openMenuKey === caret.menu}
              <div class="split-row">
                <MenuRow item={def} split onActivate={() => def.run()} />
                <button
                  type="button"
                  class="split-caret"
                  class:is-open={menuOpen}
                  class:is-danger={caret.danger}
                  aria-label={caret.ariaLabel}
                  title={caret.ariaLabel}
                  aria-haspopup={caret.menu ? "menu" : undefined}
                  aria-expanded={caret.menu ? menuOpen : undefined}
                  disabled={caret.disabled}
                  onclick={(event) => {
                    if (caret.menu) toggleRowMenu(caret.menu, event.currentTarget);
                    else caret.run?.();
                  }}
                >
                  <CaretIcon size={11} />
                </button>
              </div>
            {:else}
              <MenuRow item={def} onActivate={() => def.run()} />
            {/if}
          </div>
        {/if}
      {/if}
    {/snippet}
  </PanelRows>
  {#if status === undefined && !!env.repoRoot}
    {#each [58, 52, 66] as width, index (index)}
      <div class="flex min-h-8 items-center gap-2 px-2 py-[0.3125rem]" aria-hidden="true">
        <Skeleton class="size-4 shrink-0 rounded opacity-45" />
        <Skeleton class="h-3 rounded opacity-45" style="width: {width}%" />
      </div>
    {/each}
  {/if}
</div>
<DropdownMenu.Root bind:open={rowMenuOpen}>
  <DropdownMenu.Content
    customAnchor={openRowEl}
    side="bottom"
    align="start"
    sideOffset={4}
    alignOffset={0}
    collisionPadding={8}
    onInteractOutside={(event) => {
      // The caret is the menu's trigger — let its click toggle the menu rather
      // than closing here and immediately reopening.
      if ((event.target as Element | null)?.closest?.(".split-caret"))
        event.preventDefault();
    }}
    onCloseAutoFocus={(event) => {
      // No bits-ui trigger to return to; the prompt is the next natural stop.
      event.preventDefault();
      requestInputFocus();
    }}
  >
    {#if openMenuKey === "commit"}
      {#each model.commit.steps as step (step.key)}
        {@render menuItem(step.label, {
          icon: MENU_STEP_ICON[step.key],
          onclick: () => {
            closeRowMenu();
            // "Commit…" is the with-options half of the row: it opens the
            // composer rather than running straight away.
            if (step.key === "commit_with_options") openCommitComposer(step);
            else void actions.run(step.action);
          },
          disabled: step.disabled || !canGit || actions.running,
          title: step.reason,
        })}
      {/each}
      {@render menuItem(
        actions.syncing ? "Syncing…" : "Sync with remote",
        {
          icon: GitPullIcon,
          onclick: () => {
            closeRowMenu();
            void actions.sync();
          },
          trail: folder ? undefined : comboHint("orb.sync"),
          disabled: !canGit || actions.syncing || model.sync.disabled,
          title: model.sync.reason,
        },
      )}
    {:else if openMenuKey === "pull-requests"}
      {#each model.pullRequest.steps as step (step.key)}
        {@render menuItem(step.label, {
          icon: MENU_STEP_ICON[step.key],
          onclick: () => {
            closeRowMenu();
            void actions.run(step.action);
          },
          disabled: step.disabled || !canGit || actions.running,
          title: step.reason,
        })}
      {/each}
      {#if prUrl}
        {@render menuItem("Copy link", {
          icon: LinkIcon,
          onclick: () => {
            closeRowMenu();
            void copyPrLink(prUrl);
          },
        })}
        {#if mayEditSession && !activePr}
          {@const url = prUrl}
          {@render menuItem("Unlink from session", {
            icon: XIcon,
            onclick: () => {
              closeRowMenu();
              void changePullRequestLink(url, false);
            },
          })}
        {/if}
        <DropdownMenu.Separator />
      {:else if branchPullRequestDismissed && checkoutPrUrl && mayEditSession}
        {@const url = checkoutPrUrl}
        {@render menuItem("Link pull request to session", {
          icon: LinkIcon,
          onclick: () => {
            closeRowMenu();
            void changePullRequestLink(url, true);
          },
        })}
        <DropdownMenu.Separator />
      {/if}
      {#if openPrs.length > 0}
        {#each openPrs.slice(0, 5) as pr (pr.number)}
          {@render menuItem(pr.title, {
            icon: GitPullRequestIcon,
            onclick: () => openPr(pr),
            trail: `#${pr.number}`,
          })}
        {/each}
        <DropdownMenu.Separator />
      {/if}
      {@render menuItem("Review a PR…", {
        icon: MagnifyingGlassIcon,
        onclick: () => {
          closeRowMenu();
          window.dispatchEvent(
            new CustomEvent("solus:review-pr", {
              detail: {
                tabId: sourceId || undefined,
                cwd: env.cwd,
                checkout: env.checkout,
              },
            }),
          );
        },
      })}
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>

{#if commitComposerOpen}
  <CommitComposer
    {sourceId}
    action={composerAction}
    {session}
    {environmentStore}
    {actions}
    {folder}
    onClose={closeCommitComposer}
  />
{/if}

{#if publishDialogOpen}
  <PublishRepositoryDialog {sourceId} {folder} onClose={closePublishDialog} />
{/if}

<style>
  .menu-list {
    display: flex;
    flex-direction: column;
    gap: 0.0625rem;
    margin-bottom: 0.5rem;
  }
  .row-wrap {
    display: flex;
    flex-direction: column;
  }

  .split-row {
    display: flex;
    align-items: stretch;
    gap: 0.0625rem;
  }
  .split-caret {
    flex-shrink: 0;
    width: 1.625rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 0.4375rem;
    background: transparent;
    color: var(--solus-text-tertiary);
    cursor: pointer;
    transition:
      background-color 0.15s ease,
      color 0.15s ease;
  }
  .split-caret:hover,
  .split-caret[aria-expanded="true"],
  .split-caret.is-open {
    background: var(--solus-surface-hover);
    color: var(--solus-text-primary);
  }
  .split-caret.is-danger {
    color: var(--solus-status-error);
  }
  .split-caret.is-danger:hover {
    background: var(--solus-status-error-bg);
    color: var(--solus-status-error);
  }
  .split-caret:focus-visible {
    outline: none;
    box-shadow: 0 0 0 0.125rem
      color-mix(in srgb, var(--solus-accent) 35%, transparent);
  }
  .split-caret:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .split-caret:disabled:hover {
    background: transparent;
    color: var(--solus-text-tertiary);
  }
</style>
