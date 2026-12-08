import * as Schema from "effect/Schema";
import * as HttpServerRespondable from "effect/http/HttpServerRespondable";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  PullRequestActor,
  PullRequestLabel,
  PullRequestReaction,
  PullRequestReactionContent,
  PullRequestState,
} from "./pullRequest.ts";

export const IssueTrackerKind = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z][a-z0-9-]*$/),
).pipe(Schema.brand("IssueTrackerKind"));
export type IssueTrackerKind = typeof IssueTrackerKind.Type;

export const IssueTrackerAccountId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/),
).pipe(Schema.brand("IssueTrackerAccountId"));
export type IssueTrackerAccountId = typeof IssueTrackerAccountId.Type;

export const IssueActor = PullRequestActor;
export type IssueActor = typeof IssueActor.Type;

export const IssueLabel = PullRequestLabel;
export type IssueLabel = typeof IssueLabel.Type;

export const IssueStateCategory = Schema.Literals(["open", "closed"]);
export type IssueStateCategory = typeof IssueStateCategory.Type;

export const IssueState = Schema.Struct({
  category: IssueStateCategory,
  name: TrimmedNonEmptyString,
  closeReason: Schema.optional(TrimmedNonEmptyString),
});
export type IssueState = typeof IssueState.Type;

export const IssueListState = Schema.Literals(["all", "open", "closed"]);
export type IssueListState = typeof IssueListState.Type;

export const IssueInvolvement = Schema.Literals(["all", "assigned", "authored", "mentioned"]);
export type IssueInvolvement = typeof IssueInvolvement.Type;

export const IssueListSort = Schema.Literals(["updated", "created"]);
export type IssueListSort = typeof IssueListSort.Type;

export const IssueReactionContent = PullRequestReactionContent;
export type IssueReactionContent = typeof IssueReactionContent.Type;

export const IssueReaction = PullRequestReaction;
export type IssueReaction = typeof IssueReaction.Type;

export const IssueRef = Schema.Struct({
  projectId: ProjectId,
  tracker: IssueTrackerKind,
  host: Schema.optional(TrimmedNonEmptyString),
  scope: TrimmedNonEmptyString,
  key: TrimmedNonEmptyString,
});
export type IssueRef = typeof IssueRef.Type;

export const IssueScopeRef = Schema.Struct({
  projectId: ProjectId,
  tracker: IssueTrackerKind,
  host: Schema.optional(TrimmedNonEmptyString),
  scope: TrimmedNonEmptyString,
});
export type IssueScopeRef = typeof IssueScopeRef.Type;

export const IssueSummary = Schema.Struct({
  tracker: IssueTrackerKind,
  host: TrimmedNonEmptyString,
  scope: TrimmedNonEmptyString,
  key: TrimmedNonEmptyString,
  displayKey: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
  author: Schema.NullOr(IssueActor),
  state: IssueState,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
  assignees: Schema.Array(IssueActor),
  labels: Schema.Array(IssueLabel),
  commentCount: NonNegativeInt,
});
export type IssueSummary = typeof IssueSummary.Type;

export const IssueListEntry = Schema.Struct({
  ...IssueSummary.fields,
  projectId: ProjectId,
  projectTitle: TrimmedNonEmptyString,
  solusPlanningStatus: Schema.optionalKey(Schema.String),
});
export type IssueListEntry = typeof IssueListEntry.Type;

export const IssueCommentAudience = Schema.Literals(["internal", "public"]);
export type IssueCommentAudience = typeof IssueCommentAudience.Type;

export const IssueComment = Schema.Struct({
  internal: Schema.optionalKey(Schema.Boolean),
  sendError: Schema.optionalKey(Schema.String),
  id: TrimmedNonEmptyString,
  author: Schema.NullOr(IssueActor),
  body: Schema.String,
  createdAt: IsoDateTime,
  url: Schema.NullOr(Schema.String),
  reactions: Schema.optional(Schema.Array(IssueReaction)),
});
export type IssueComment = typeof IssueComment.Type;

export const IssueEventKind = Schema.Literals([
  "closed",
  "reopened",
  "labeled",
  "unlabeled",
  "assigned",
  "unassigned",
  "renamed",
  "referenced",
  "state-changed",
]);
export type IssueEventKind = typeof IssueEventKind.Type;

export const IssueEventReference = Schema.Struct({
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  kind: Schema.Literals(["issue", "pull-request"]),
  url: TrimmedNonEmptyString,
});
export type IssueEventReference = typeof IssueEventReference.Type;

export const IssueEvent = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: IssueEventKind,
  actor: Schema.NullOr(IssueActor),
  createdAt: IsoDateTime,
  detail: Schema.NullOr(TrimmedNonEmptyString),
  reference: Schema.optional(IssueEventReference),
});
export type IssueEvent = typeof IssueEvent.Type;

export const IssueLinkedPullRequest = Schema.Struct({
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  title: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
  state: PullRequestState,
  isDraft: Schema.Boolean,
  closesIssue: Schema.Boolean,
});
export type IssueLinkedPullRequest = typeof IssueLinkedPullRequest.Type;

export const IssueCapabilities = Schema.Struct({
  create: Schema.Boolean,
  edit: Schema.Boolean,
  comment: Schema.Boolean,
  commentAudiences: Schema.optionalKey(Schema.Boolean),
  labels: Schema.Boolean,
  assignees: Schema.Boolean,
  reactions: Schema.Boolean,
  templates: Schema.Boolean,
  linkedPullRequests: Schema.Boolean,
  events: Schema.Boolean,
  search: Schema.Boolean,
});
export type IssueCapabilities = typeof IssueCapabilities.Type;

export const IssueViewerPermissions = Schema.Struct({
  setState: Schema.Boolean,
  comment: Schema.Boolean,
  edit: Schema.Boolean,
  labels: Schema.Boolean,
  assignees: Schema.Boolean,
});
export type IssueViewerPermissions = typeof IssueViewerPermissions.Type;

export const IssueDetail = Schema.Struct({
  ...IssueSummary.fields,
  projectId: ProjectId,
  projectTitle: TrimmedNonEmptyString,
  writable: Schema.Boolean,
  capabilities: IssueCapabilities,
  viewerPermissions: IssueViewerPermissions,
  states: Schema.Array(IssueState),
  viewer: Schema.NullOr(TrimmedNonEmptyString),
  body: Schema.String,
  reactions: Schema.optional(Schema.Array(IssueReaction)),
  comments: Schema.Array(IssueComment),
  commentsCursor: Schema.NullOr(TrimmedNonEmptyString),
  events: Schema.Array(IssueEvent),
  linkedPullRequests: Schema.Array(IssueLinkedPullRequest),
});
export type IssueDetail = typeof IssueDetail.Type;

export const IssueCommentsPageInput = Schema.Struct({
  ...IssueRef.fields,
  cursor: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
});
export type IssueCommentsPageInput = typeof IssueCommentsPageInput.Type;

export const IssueCommentsPage = Schema.Struct({
  comments: Schema.Array(IssueComment),
  nextCursor: Schema.NullOr(TrimmedNonEmptyString),
});
export type IssueCommentsPage = typeof IssueCommentsPage.Type;

export const IssueListCursors = Schema.Record(
  TrimmedNonEmptyString,
  TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
);
export type IssueListCursors = typeof IssueListCursors.Type;

export const ISSUE_LIST_MAX_EXCLUDED_PROJECTS = 1_000;

export const IssueListInput = Schema.Struct({
  state: IssueListState,
  involvement: Schema.optional(IssueInvolvement),
  projectId: Schema.optional(ProjectId),
  excludeProjectIds: Schema.optional(
    Schema.Array(ProjectId).check(Schema.isMaxLength(ISSUE_LIST_MAX_EXCLUDED_PROJECTS)),
  ),
  host: Schema.optional(TrimmedNonEmptyString),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  cursors: Schema.optional(IssueListCursors),
  refresh: Schema.optional(Schema.Boolean),
  query: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  labels: Schema.optional(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(200))).check(
      Schema.isMaxLength(20),
    ),
  ),
  assignee: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(320))),
  sort: Schema.optional(IssueListSort),
});
export type IssueListInput = typeof IssueListInput.Type;

export const IssueTrackerSummary = Schema.Struct({
  tracker: IssueTrackerKind,
  host: TrimmedNonEmptyString,
  projectCount: PositiveInt,
  capabilities: Schema.NullOr(IssueCapabilities),
  configured: Schema.Boolean,
  detail: Schema.NullOr(TrimmedNonEmptyString),
});
export type IssueTrackerSummary = typeof IssueTrackerSummary.Type;

export const IssueListProjectError = Schema.Struct({
  projectId: ProjectId,
  projectTitle: TrimmedNonEmptyString,
  message: TrimmedNonEmptyString,
});
export type IssueListProjectError = typeof IssueListProjectError.Type;

export const IssueListResult = Schema.Struct({
  viewers: Schema.Record(TrimmedNonEmptyString, TrimmedNonEmptyString),
  trackers: Schema.Array(IssueTrackerSummary),
  entries: Schema.Array(IssueListEntry),
  errors: Schema.Array(IssueListProjectError),
  nextCursors: IssueListCursors,
  scopes: Schema.optional(Schema.Array(IssueScopeRef)),
});
export type IssueListResult = typeof IssueListResult.Type;

const IssueTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(1024));

const IssueBody = Schema.String.check(Schema.isMaxLength(65_536));
const CommentBody = Schema.String.check(Schema.isNonEmpty()).check(Schema.isMaxLength(65_536));

export const IssueCreateInput = Schema.Struct({
  ...IssueScopeRef.fields,
  title: IssueTitle,
  body: IssueBody,
  labels: Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(50)),
  assignees: Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(25)),
});
export type IssueCreateInput = typeof IssueCreateInput.Type;

export const IssueCreateResult = Schema.Struct({
  key: TrimmedNonEmptyString,
  displayKey: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
});
export type IssueCreateResult = typeof IssueCreateResult.Type;

export const IssueCommentInput = Schema.Struct({
  ...IssueRef.fields,
  body: CommentBody,
  audience: Schema.optionalKey(IssueCommentAudience),
});
export type IssueCommentInput = typeof IssueCommentInput.Type;

export const IssueUpdateInput = Schema.Struct({
  ...IssueRef.fields,
  title: Schema.optional(IssueTitle),
  body: Schema.optional(IssueBody),
  labels: Schema.optional(Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(50))),
  assignees: Schema.optional(Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(25))),
});
export type IssueUpdateInput = typeof IssueUpdateInput.Type;

export const IssueSetStateInput = Schema.Struct({
  ...IssueRef.fields,
  state: TrimmedNonEmptyString,
});
export type IssueSetStateInput = typeof IssueSetStateInput.Type;

export const IssueReactionInput = Schema.Struct({
  ...IssueRef.fields,
  subjectId: Schema.optional(TrimmedNonEmptyString),
  content: IssueReactionContent,
  reacted: Schema.Boolean,
});
export type IssueReactionInput = typeof IssueReactionInput.Type;

export const IssueTemplate = Schema.Struct({
  key: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  about: Schema.String,
  title: Schema.String,
  body: Schema.String,
  labels: Schema.Array(TrimmedNonEmptyString),
  assignees: Schema.Array(TrimmedNonEmptyString),
});
export type IssueTemplate = typeof IssueTemplate.Type;

export const IssueExternalTemplate = Schema.Struct({
  name: TrimmedNonEmptyString,
  about: Schema.String,
  url: TrimmedNonEmptyString,
});
export type IssueExternalTemplate = typeof IssueExternalTemplate.Type;

export const IssueTemplateList = Schema.Struct({
  templates: Schema.Array(IssueTemplate),
  externalTemplates: Schema.optional(Schema.Array(IssueExternalTemplate)),
  blankIssuesEnabled: Schema.Boolean,
});
export type IssueTemplateList = typeof IssueTemplateList.Type;

export const IssueLabelCandidate = Schema.Struct({
  ...IssueLabel.fields,
  description: Schema.NullOr(Schema.String),
});
export type IssueLabelCandidate = typeof IssueLabelCandidate.Type;

export const IssueAssigneeCandidate = Schema.Struct({
  ...IssueActor.fields,
  id: TrimmedNonEmptyString,
});
export type IssueAssigneeCandidate = typeof IssueAssigneeCandidate.Type;

export const IssueCandidates = Schema.Struct({
  assigneeSearch: Schema.optional(Schema.Boolean),
  labels: Schema.Array(IssueLabelCandidate),
  assignees: Schema.Array(IssueAssigneeCandidate),
  truncated: Schema.Boolean,
});
export type IssueCandidates = typeof IssueCandidates.Type;

export const IssueUnavailableReason = Schema.Literals([
  "tool-missing",
  "unauthenticated",
  "tracker-unsupported",
]);
export type IssueUnavailableReason = typeof IssueUnavailableReason.Type;

export class IssueUnavailableError extends Schema.TaggedError<IssueUnavailableError>()(
  "IssueUnavailableError",
  {
    reason: IssueUnavailableReason,
    tracker: Schema.optional(IssueTrackerKind),
    cause: Schema.optional(Schema.Defect()),
  },
  { httpApiStatus: 503 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(IssueUnavailableError)(this, { status: 503 });
  }

  override get message(): string {
    switch (this.reason) {
      case "tool-missing":
        return "The tool this tracker is read through is not installed or set up.";
      case "unauthenticated":
        return "This tracker has no working credentials.";
      case "tracker-unsupported":
        return "Issues cannot be browsed for this project yet.";
    }
  }
}

export class IssueOperationError extends Schema.TaggedError<IssueOperationError>()(
  "IssueOperationError",
  {
    operation: Schema.String,
    detail: TrimmedNonEmptyString,
    reason: Schema.optional(Schema.Literals(["not-found", "read-only", "rate-limited"])),
    retryAt: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
  { httpApiStatus: 502 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(IssueOperationError)(this, { status: 502 });
  }

  override get message(): string {
    return `Issue operation ${this.operation} failed: ${this.detail}`;
  }
}

export type IssueError = IssueUnavailableError | IssueOperationError;

export const ThreadIssueLinkSource = Schema.Literals(["manual", "agent"]);
export type ThreadIssueLinkSource = typeof ThreadIssueLinkSource.Type;

export const ThreadIssueKey = Schema.Struct({
  tracker: IssueTrackerKind,
  host: TrimmedNonEmptyString,
  scope: TrimmedNonEmptyString,
  key: TrimmedNonEmptyString,
});
export type ThreadIssueKey = typeof ThreadIssueKey.Type;

export const ThreadIssueLink = Schema.Struct({
  ...ThreadIssueKey.fields,
  projectId: ProjectId,
  url: TrimmedNonEmptyString,
  source: ThreadIssueLinkSource,
  linkedAt: IsoDateTime,
  displayKey: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
});
export type ThreadIssueLink = typeof ThreadIssueLink.Type;

export function threadIssueKeyOf(key: ThreadIssueKey): string {
  return `${key.tracker}\u0000${key.host.trim().toLowerCase()}\u0000${key.scope.trim().toLowerCase()}\u0000${key.key.trim()}`;
}

export function threadIssueKeysEqual(left: ThreadIssueKey, right: ThreadIssueKey): boolean {
  return threadIssueKeyOf(left) === threadIssueKeyOf(right);
}

export const IssueLinkedThreadsResult = Schema.Struct({
  threads: Schema.Array(
    Schema.Struct({
      id: ThreadId,
      projectId: ProjectId,
      title: Schema.String,
      archivedAt: Schema.NullOr(IsoDateTime),
      settled: Schema.Boolean,
    }),
  ),
});
export type IssueLinkedThreadsResult = typeof IssueLinkedThreadsResult.Type;

export const StandaloneIssueTrackerDescriptor = Schema.Struct({
  tracker: IssueTrackerKind,
  displayName: TrimmedNonEmptyString,
  host: TrimmedNonEmptyString,
  scopeNoun: TrimmedNonEmptyString,
  credential: Schema.Struct({
    label: TrimmedNonEmptyString,
    helpUrl: Schema.NullOr(TrimmedNonEmptyString),
  }),
});
export type StandaloneIssueTrackerDescriptor = typeof StandaloneIssueTrackerDescriptor.Type;

export const MAX_ISSUE_TRACKER_ADDITIONAL_SCOPES = 250;

export const IssueTrackerProjectBinding = Schema.Struct({
  tracker: IssueTrackerKind,
  accountId: Schema.optional(IssueTrackerAccountId),
  scope: TrimmedNonEmptyString,
  additionalScopes: Schema.optionalKey(
    Schema.Array(TrimmedNonEmptyString).check(
      Schema.isMaxLength(MAX_ISSUE_TRACKER_ADDITIONAL_SCOPES),
    ),
  ),
});
export type IssueTrackerProjectBinding = typeof IssueTrackerProjectBinding.Type;

export const issueTrackerBindingScopes = (binding: IssueTrackerProjectBinding) => [
  binding.scope,
  ...(binding.additionalScopes ?? []),
];

export const IssueTrackerScope = Schema.Struct({
  key: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
});
export type IssueTrackerScope = typeof IssueTrackerScope.Type;

export const IssueTrackerConnection = Schema.Struct({
  ...StandaloneIssueTrackerDescriptor.fields,
  accountId: Schema.optional(IssueTrackerAccountId),
  connected: Schema.Boolean,
  account: Schema.NullOr(TrimmedNonEmptyString),
  detail: Schema.NullOr(TrimmedNonEmptyString),
  workspace: Schema.optional(TrimmedNonEmptyString),
  scopes: Schema.Array(IssueTrackerScope),
});
export type IssueTrackerConnection = typeof IssueTrackerConnection.Type;

export const IssueTrackerConnectionList = Schema.Struct({
  trackers: Schema.Array(IssueTrackerConnection),
  accounts: Schema.optional(Schema.Array(IssueTrackerConnection)),
  bindings: Schema.Record(ProjectId, IssueTrackerProjectBinding),
  accountBindings: Schema.optional(Schema.Record(ProjectId, IssueTrackerProjectBinding)),
});
export type IssueTrackerConnectionList = typeof IssueTrackerConnectionList.Type;

export const IssueTrackerConnectInput = Schema.Struct({
  tracker: IssueTrackerKind,
  accountId: Schema.optional(IssueTrackerAccountId),
  addAccount: Schema.optional(Schema.Boolean),
  token: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(4_096))),
});
export type IssueTrackerConnectInput = typeof IssueTrackerConnectInput.Type;

export const IssueTrackerBindProjectInput = Schema.Struct({
  projectId: ProjectId,
  binding: Schema.NullOr(IssueTrackerProjectBinding),
  accountId: Schema.optionalKey(IssueTrackerAccountId),
});
export type IssueTrackerBindProjectInput = typeof IssueTrackerBindProjectInput.Type;

export class IssueTrackerConnectionError extends Schema.TaggedError<IssueTrackerConnectionError>()(
  "IssueTrackerConnectionError",
  {
    tracker: IssueTrackerKind,
    reason: Schema.Literals(["unknown-tracker", "rejected", "failed"]),
    detail: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
  { httpApiStatus: 502 },
) {
  [HttpServerRespondable.symbol]() {
    return HttpServerResponse.schemaJson(IssueTrackerConnectionError)(this, { status: 502 });
  }

  override get message(): string {
    return `${this.tracker} connection failed: ${this.detail}`;
  }
}
