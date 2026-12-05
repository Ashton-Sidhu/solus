import type { SessionExecution } from "@solus/contracts/session-execution";
import type { AgentActivity } from "@solus/contracts/agent-activity";
import { hostPathBaseName, isAbsoluteHostPath } from "@solus/contracts/host-path";
import type { SessionPullRequestState, SessionPullRequestWatchOutcome } from "@solus/contracts/session-pull-requests";
import type { SessionState, SessionView } from "@solus/contracts/session-state";
import { worktreeProjectRoot, type PinnedSession, type SessionPlace, type SessionRecord, type SessionStatus } from "@solus/contracts/types";
import type { SolusThreadShell } from "./thread-directory";

export type ThreadListV2Status =
  | "approval"
  | "input"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";

export function threadTitle(record: Pick<SessionRecord, "customTitle" | "title" | "slug">): string {
  return record.customTitle || record.title || record.slug || "Untitled session";
}

export function resolveThreadListV2Status(
  record: Pick<SessionRecord, "status" | "hasPendingQuestion">,
  liveStatus: SessionStatus | undefined,
  hasPendingQuestion = liveStatus === undefined && record.hasPendingQuestion === true,
): ThreadListV2Status {
  if (hasPendingQuestion && liveStatus !== "awaiting_plan") return "input";
  switch (liveStatus) {
    case "awaiting_plan":
      return "approval";
    case "awaiting_input":
      return "input";
    case "connecting":
    case "running":
      return "working";
    case "background":
      return "waiting";
    case "failed":
    case "dead":
      return "failed";
    case "rate_limited":
      return "limited";
    case "idle":
    case "completed":
    case "interrupted":
      return "ready";
    case undefined:
      return record.status === "running" ? "working" : "ready";
  }
}




export function threadProjectPath(record: {
  readonly projectPath: string;
  readonly cwd?: string | null;
  readonly projectRoot?: string | null;
}): string {
  return record.projectRoot || (record.cwd ? worktreeProjectRoot(record.cwd) : "") || record.projectPath;
}

export function threadProjectKey(
  thread: SolusThreadShell,
  projectKeys: ReadonlySet<string>,
): string {
  const rootKey = `${thread.hostId}\u0000${threadProjectPath(thread.record)}`;
  if (projectKeys.has(rootKey)) return rootKey;
  return `${thread.hostId}\u0000${thread.record.projectPath}`;
}

export function isChatSession(record: { readonly place?: SessionPlace | null }): boolean {
  return record.place === "chat";
}

export function threadFaviconRoot(
  record: { readonly projectPath: string; readonly cwd?: string | null; readonly projectRoot?: string | null; readonly place?: SessionPlace | null },
  listedProjectPath: string | null,
): string | null {
  if (listedProjectPath) return listedProjectPath;
  if (isChatSession(record)) return null;
  const path = threadProjectPath(record);
  return isAbsoluteHostPath(path) ? path : null;
}

export function threadProjectFallbackTitle(record: SessionRecord): string {
  if (isChatSession(record)) return "Chat";
  const path = threadProjectPath(record);
  return hostPathBaseName(path) || path;
}

export function watchRefusalMessage(outcome: SessionPullRequestWatchOutcome): string | null {
  switch (outcome) {
    case "started":
    case "already-watching":
    case "stopped":
      return null;
    case "session-settled":
      return "This thread is settled. Un-settle it to watch its pull request.";
    case "not-linked":
      return "This pull request is no longer linked to the thread.";
    case "missing":
      return "The code host no longer has this pull request.";
    case "merged":
    case "closed":
      return `This pull request is ${outcome}, so there is nothing to watch.`;
  }
}

export interface ThreadListV2Facts {
  readonly attention?: ReadonlyMap<string, import("@solus/contracts/attention-types").AttentionEntry>;
  readonly pins?: ReadonlyMap<string, PinnedSession>;
  readonly states: ReadonlyMap<string, SessionState>;
  readonly views: ReadonlyMap<string, SessionView>;
  readonly executions?: ReadonlyMap<string, SessionExecution>;
  readonly liveStatus: ReadonlyMap<string, SessionStatus>;
  readonly pendingQuestions?: ReadonlySet<string>;
  readonly awaitingApprovals?: ReadonlySet<string>;
  readonly agentActivity?: ReadonlyMap<string, AgentActivity>;
  readonly statusSince?: ReadonlyMap<string, number>;
  readonly viewedAt?: ReadonlyMap<string, number | null>;
  readonly unread?: ReadonlyMap<string, boolean>;
  readonly pullRequests: ReadonlyMap<string, SessionPullRequestState>;
}
