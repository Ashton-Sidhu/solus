import { hosts } from "../../../contexts/hosts/hosts.svelte";
import { serverConnections } from "@solus/client-core/server-connections";
import type { AutomationLive, IssueLive, NotificationLive, PullRequestLive } from "@solus/client-core/notifications/subjects/subject-module";
import type { NotificationPr, NotificationSubject } from "@solus/contracts/notifications";
import { repositoryKeyOf } from "@solus/contracts/repository-key";
import { repositoryContext } from "../../../contexts/prs/linked-pr";
import type { PullRequest } from "../../../contexts/prs/pull-request.svelte";
import type { PullRequestsContext } from "../../../contexts/prs/pull-requests.context.svelte";
import type { WorkspaceContext } from "../../../contexts/workspace/workspace.context.svelte";
import { mergeReadiness, type MergeAction } from "../../pr-review/lib/merge-readiness";
import { prMergeConfirmation } from "../../prs/lib/pr-row-actions";

export class NotificationLiveState {
  constructor(private readonly workspace: WorkspaceContext, private readonly pullRequests: PullRequestsContext) {}

  read(subject: NotificationSubject, serverId: string): NotificationLive | null {
    switch (subject.kind) {
      case "pull-request": return this.pullRequest(subject.pr, serverId);
      case "issue": return this.issue(subject.issueId);
      case "automation": return this.automation(subject.automationId, serverId);
      default: return null;
    }
  }

  watch(subject: NotificationSubject, serverId: string): () => void {
    if (subject.kind === "automation") return this.workspace.automationsStore.watchHost(serverId);
    if (subject.kind !== "pull-request") return () => {};
    const api = serverConnections.apiFor(serverId);
    const ctx = this.contextOf(subject.pr);
    const { projects, guides } = this.pullRequests;
    const { number } = subject.pr;
    void projects.get(api, serverId, ctx).get(number).loadDetail()
      .then((pr) => guides.loadMetadata(api, serverId, ctx, [pr]))
      .catch(() => {});
    return projects.want(api, serverId, ctx, [{ kind: "review", number }]);
  }

  private contextOf(pr: NotificationPr) {
    return repositoryContext(this.workspace.ctx, repositoryKeyOf(pr));
  }

  livePr(subject: NotificationPr, serverId: string) {
    return this.pullRequests.projects.livePr(serverId, repositoryKeyOf(subject), subject.number);
  }

  private pullRequest(subject: NotificationPr, serverId: string): PullRequestLive | null {
    const pr = this.livePr(subject, serverId);
    if (!pr) return null;
    const { action } = mergeReadiness({ detail: pr, checks: pr.checks, checksLoadFailed: pr.checksLoadFailed });
    const ctx = this.contextOf(subject);
    const { guides } = this.pullRequests;
    const guide = guides.statusFor(serverId, ctx, pr.number);
    const hasGuide = guide === "ready" || guide === "queued" || guide === "generating";
    return {
      kind: "pull-request",
      approve: mayApprove(pr) ? () => approve(pr) : null,
      merge: mergeCommand(pr, action),
      updateBranch: action?.kind === "update-branch" ? async () => { await pr.updateBranch(); } : null,
      generateGuide: hasGuide ? null : () => guides.request(serverConnections.apiFor(serverId), serverId, ctx, [pr.number]),
    };
  }

  private issue(issueId: string): IssueLive {
    return {
      kind: "issue",
      startSession: async () => {
        const issue = this.workspace.issuesStore.get(issueId);
        if (!issue.isKnown) await issue.loadDetails();
        await this.workspace.opening.openTaskSession(issue);
      },
    };
  }

  private automation(automationId: string, serverId: string): AutomationLive | null {
    const { automationsStore } = this.workspace;
    if (automationsStore.hostFor(automationId) !== serverConnections.resolveId(serverId)) return null;
    const automation = automationsStore.get(automationId);
    if (!automation || automation.archivedAt) return null;
    const me = hosts.get(serverId)?.me;
    const resource = { kind: "automation" as const, id: automation.id, role: automation.role };
    return {
      kind: "automation",
      isEnabled: automation.enabled,
      mayEdit: me?.may("edit", resource) ?? false,
      mayRun: automation.lastRunStatus !== "running" && (me?.may("drive", resource) ?? false),
    };
  }
}

function mayApprove(pr: PullRequest): boolean {
  return pr.state === "open"
    && pr.capabilities.reviewVerdicts.includes("approve")
    && pr.viewerPermissions.reviewVerdicts.includes("approve");
}

function approve(pr: PullRequest): Promise<void> {
  return pr.submitReview({ body: "", event: "APPROVE", commitId: pr.headSha, baseSha: pr.baseSha, comments: [] });
}

function mergeCommand(pr: PullRequest, action: MergeAction | null): PullRequestLive["merge"] {
  if (action?.kind !== "merge") return null;
  return { label: action.label, confirm: prMergeConfirmation(pr), run: async () => { await pr.merge(action.method); } };
}
