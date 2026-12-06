import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  RunId,
  RuntimeRequestId,
  type RuntimeMode,
  type ThreadIssueLink,
  type ThreadPullRequestLink,
  type OrchestrationV2ProviderGoal,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import {
  sessionRecordStatusOf,
  type AgentId,
  type PermissionMode,
  type SessionRecord,
  type SessionStatus,
  type ThreadGoal,
} from "@solus/contracts/types";
import { providerDefaultModel } from "@solus/contracts/provider-model-settings";
import type { SessionIssueLink } from "@solus/contracts/task-types";

export type SessionRow = Pick<
  SessionRecord,
  | "sessionId"
  | "provider"
  | "earlierProviders"
  | "projectPath"
  | "model"
  | "title"
  | "customTitle"
  | "createdAt"
  | "lastActivityAt"
  | "branch"
  | "cwd"
  | "isWorktree"
  | "view"
  | "state"
  | "pullRequests"
  | "issues"
  | "hasPendingQuestion"
  | "execution"
  | "status"
> & Partial<Pick<SessionRecord, "projectRoot" | "startedBy" | "parentSessionId" | "rootSessionId">>;

interface SessionActivity {
  pullRequests?: readonly ThreadPullRequestLink[] | undefined;
  liveStatus?: SessionStatus | undefined;
  since?: number | undefined;
  viewedAt?: number | null;
  pendingQuestion?: boolean | undefined;
  projectPath?: string | undefined;
}

export function sessionIssueLinks(links: readonly SessionIssueLink[], projectId: ProjectId): ThreadIssueLink[] {
  return links.flatMap((link) => {
    const url = link.url && URL.canParse(link.url) ? new URL(link.url) : null;
    if (!url) return [];
    const github = link.providerId === "github" ? url.pathname.match(/^\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)\/?$/) : null;
    const scope = github?.[1] ?? link.providerId;
    const key = github?.[2] ?? link.reference;
    if (!key) return [];
    const displayKey = github ? "#" + key : key;
    return [{
      tracker: IssueTrackerKind.make(link.providerId),
      host: url.host,
      scope,
      key,
      projectId,
      url: url.toString(),
      source: link.source === "agent" ? "agent" : "manual",
      linkedAt: new Date(link.linkedAt).toISOString(),
      displayKey,
      title: link.title || displayKey,
    }];
  });
}

export function toRuntimeMode(mode: PermissionMode): RuntimeMode {
  if (mode === "accept-edits") return "auto-accept-edits";
  return mode === "auto" || mode === "full-access" ? mode : "approval-required";
}

const goalStatus = {
  active: "active",
  paused: "paused",
  complete: "complete",
  blocked: "blocked",
  budgetLimited: "budget_limited",
  usageLimited: "usage_limited",
} as const satisfies Record<ThreadGoal["status"], OrchestrationV2ProviderGoal["status"]>;

export function toProviderGoal(goal: ThreadGoal | null): OrchestrationV2ProviderGoal | null {
  const objective = goal?.objective.trim();
  if (!goal || !objective) return null;
  return {
    objective,
    status: goalStatus[goal.status],
    ...(goal.tokensUsed !== undefined && { tokensUsed: goal.tokensUsed }),
    ...(goal.tokenBudget !== undefined && { tokenBudget: goal.tokenBudget }),
    ...(goal.timeUsedSeconds !== undefined && { timeUsedSeconds: Math.round(goal.timeUsedSeconds) }),
  };
}

export function toThreadShell(
  hostId: string,
  record: SessionRow,
  mode: PermissionMode = "supervised",
  view = record.view,
  state = record.state,
  pinnedAt?: number,
  activity?: SessionActivity,
) {
  return presentThreadShell(
    EnvironmentId.make(hostId),
    sessionShell(record, mode, view, state, pinnedAt, activity),
  );
}

function toProviderInstanceId(provider: AgentId): ProviderInstanceId {
  return ProviderInstanceId.make(provider === "claude-code" ? "claudeAgent" : provider);
}

export function sessionShell(
  record: SessionRow,
  mode: PermissionMode = "supervised",
  view = record.view,
  state = record.state,
  pinnedAt?: number,
  activity?: SessionActivity,
): OrchestrationV2ThreadShell {
  const settledAt = view?.settledAt ?? state?.settledAt;
  const id = ThreadId.make(record.sessionId);
  const fork = record.startedBy?.kind === "person" ? record.startedBy.fork : undefined;
  const sourceThreadId = fork ? ThreadId.make(fork.sourceSessionId) : null;
  const parentThreadId = record.parentSessionId ? ThreadId.make(record.parentSessionId) : null;
  const instanceId = toProviderInstanceId(record.provider);
  const live = activity?.liveStatus;
  const status = live === undefined ? record.status : sessionRecordStatusOf(live);
  const failed = live === "failed" || live === "dead" || live === "rate_limited";
  const busy = status === "running" && !failed;
  const runId = busy || failed || live === "completed" || live === "background" ? RunId.make(record.sessionId) : null;
  const since = activity?.since == null ? null : DateTime.makeUnsafe(activity.since);
  const question = live === undefined ? record.hasPendingQuestion : activity?.pendingQuestion;
  const requestKind =
    live === "awaiting_plan"
      ? "permission"
      : live === "awaiting_input" || question
        ? "user_input"
        : null;
  const projectId = ProjectId.make(
    activity?.projectPath || record.projectRoot || record.projectPath || "~",
  );
  const issues = record.issues?.length ? sessionIssueLinks(record.issues, projectId) : [];
  return {
    id,
    projectId,
    title: record.customTitle || record.title || "New session",
    providerInstanceId: instanceId,
    ...(record.earlierProviders && {
      providerInstanceHistory: record.earlierProviders.map(toProviderInstanceId),
    }),
    modelSelection: {
      instanceId,
      model: record.model && record.model !== "auto" ? record.model : providerDefaultModel(record.provider) ?? "auto",
    },
    runtimeMode: toRuntimeMode(mode),
    interactionMode: "default",
    ...(activity?.pullRequests && { pullRequests: activity.pullRequests }),
    ...(issues.length > 0 && { issues }),
    branch: record.branch,
    worktreePath: record.isWorktree ? record.cwd : null,
    activeProviderThreadId: null,
    lineage: parentThreadId
      ? { rootThreadId: ThreadId.make(record.rootSessionId ?? parentThreadId), parentThreadId, relationshipToParent: "subagent" }
      : sourceThreadId
      ? { rootThreadId: sourceThreadId, parentThreadId: sourceThreadId, relationshipToParent: "fork" }
      : { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: fork && sourceThreadId
      ? { type: "run", threadId: sourceThreadId, runId: RunId.make(fork.pointId) }
      : null,
    createdBy: "user",
    creationSource: "mobile",
    latestRunId: runId,
    activeRunId: busy ? runId : null,
    activityRunStartedAt: busy ? since : null,
    ...(live === "completed" || live === "background" || failed
      ? { latestRunCompletedAt: since ?? DateTime.makeUnsafe(record.lastActivityAt) }
      : {}),
    lastErrorClass: live === "rate_limited" ? "usage_limit" : null,
    status: failed ? "failed" : live === "completed" ? "completed" : status,
    pendingRuntimeRequest:
      requestKind === null
        ? null
        : {
            id: RuntimeRequestId.make(record.sessionId),
            kind: requestKind,
            createdAt: since ?? DateTime.makeUnsafe(record.lastActivityAt),
            blocking: live === "awaiting_plan" || live === "awaiting_input",
          },
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: DateTime.makeUnsafe(record.createdAt),
    updatedAt: DateTime.makeUnsafe(record.lastActivityAt),
    archivedAt: view?.archivedAt == null ? null : DateTime.makeUnsafe(view.archivedAt),
    settledOverride: settledAt == null ? null : "settled",
    settledAt: settledAt == null ? null : DateTime.makeUnsafe(settledAt),
    snoozedUntil: view?.snoozedUntil == null ? null : DateTime.makeUnsafe(view.snoozedUntil),
    pinnedAt: pinnedAt == null ? null : DateTime.makeUnsafe(pinnedAt),
    lastVisitedAt: activity?.viewedAt == null ? null : DateTime.makeUnsafe(activity.viewedAt),
    autoSettleDisabledAt: state?.autoSettleDisabledAt == null ? null : DateTime.makeUnsafe(state.autoSettleDisabledAt),
    activeOrderKey: view?.activeOrderKey ?? null,
    pinOrderKey: view?.pinOrderKey ?? null,
    deletedAt: null,
  };
}
