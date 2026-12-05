import * as Schema from "effect/Schema";
import type * as Effect from "effect/Effect";
import type {
  IssueState,
  IssueCandidates,
  IssueCapabilities,
  IssueComment,
  IssueCommentsPage,
  IssueCreateResult,
  IssueEvent,
  IssueInvolvement,
  IssueListSort,
  IssueLinkedPullRequest,
  IssueListState,
  IssueReaction,
  IssueReactionContent,
  IssueSummary,
  IssueTemplateList,
  IssueTrackerKind,
  IssueTrackerScope,
  IssueViewerPermissions,
  StandaloneIssueTrackerDescriptor,
} from "@t3tools/contracts";
import { IssueTrackerKind as IssueTrackerKindSchema } from "@t3tools/contracts";
import type { IssueLink } from "../shared/definition.ts";

export class IssueTrackerError extends Schema.TaggedError<IssueTrackerError>()(
  "IssueTrackerError",
  {
    tracker: IssueTrackerKindSchema,
    operation: Schema.String,
    reason: Schema.Literals([
      "missing-tool",
      "unauthenticated",
      "rate-limited",
      "not-found",
      "failed",
    ]),
    detail: Schema.String,
    retryAt: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `${this.tracker} failed in ${this.operation}: ${this.detail}`;
  }
}

export interface IssueScopeTarget {
  readonly cwd: string;
  readonly host: string;
  readonly scope: string;
}

export interface IssueTarget extends IssueScopeTarget {
  readonly key: string;
}

export type TrackerIssueSummary = Omit<IssueSummary, "tracker" | "host" | "scope">;
export type TrackerIssueLink = Pick<TrackerIssueSummary, "title" | "url" | "displayKey">;

export interface TrackerIssuePage {
  readonly items: ReadonlyArray<TrackerIssueSummary>;
  readonly nextCursor: string | null;
}

export interface TrackerIssueDetail extends TrackerIssueSummary {
  readonly body: string;
  readonly viewer: string | null;
  readonly viewerPermissions: IssueViewerPermissions;
  readonly states: ReadonlyArray<IssueState>;
  readonly reactions?: ReadonlyArray<IssueReaction>;
  readonly comments: ReadonlyArray<IssueComment>;
  readonly commentsCursor: string | null;
  readonly events: ReadonlyArray<IssueEvent>;
  readonly linkedPullRequests: ReadonlyArray<IssueLinkedPullRequest>;
}

export type IssueInvolvementFilter =
  | { readonly involvement: "all" }
  | { readonly involvement: Exclude<IssueInvolvement, "all">; readonly viewer: string };

export interface IssueTrackerApi {
  readonly kind: IssueTrackerKind;
  readonly capabilities: IssueCapabilities;

  readonly getViewer: (input: {
    readonly cwd: string;
    readonly host: string;
  }) => Effect.Effect<string, IssueTrackerError>;

  readonly listIssues: (
    input: IssueScopeTarget &
      IssueInvolvementFilter & {
        readonly state: IssueListState;
        readonly limit: number;
        readonly query?: string | undefined;
        readonly labels?: ReadonlyArray<string> | undefined;
        readonly assignee?: string | undefined;
        readonly sort: IssueListSort;
        readonly cursor?: string | undefined;
        readonly refresh?: boolean | undefined;
      },
  ) => Effect.Effect<TrackerIssuePage, IssueTrackerError>;

  readonly getIssue: (input: IssueTarget) => Effect.Effect<TrackerIssueDetail, IssueTrackerError>;

  readonly getIssueLink?: (
    input: IssueTarget,
  ) => Effect.Effect<TrackerIssueLink, IssueTrackerError>;

  readonly getComments: (
    input: IssueTarget & { readonly cursor: string },
  ) => Effect.Effect<IssueCommentsPage, IssueTrackerError>;

  readonly create?: (
    input: IssueScopeTarget & {
      readonly title: string;
      readonly body: string;
      readonly labels: ReadonlyArray<string>;
      readonly assignees: ReadonlyArray<string>;
    },
  ) => Effect.Effect<IssueCreateResult, IssueTrackerError>;

  readonly comment?: (
    input: IssueTarget & { readonly body: string },
  ) => Effect.Effect<void, IssueTrackerError>;

  readonly update?: (
    input: IssueTarget & {
      readonly title?: string | undefined;
      readonly body?: string | undefined;
      readonly labels?: ReadonlyArray<string> | undefined;
      readonly assignees?: ReadonlyArray<string> | undefined;
    },
  ) => Effect.Effect<void, IssueTrackerError>;

  readonly setState?: (
    input: IssueTarget & { readonly state: string },
  ) => Effect.Effect<void, IssueTrackerError>;

  readonly setReaction?: (
    input: IssueTarget & {
      readonly subjectId?: string | undefined;
      readonly content: IssueReactionContent;
      readonly reacted: boolean;
    },
  ) => Effect.Effect<void, IssueTrackerError>;

  readonly listTemplates?: (
    input: IssueScopeTarget,
  ) => Effect.Effect<IssueTemplateList, IssueTrackerError>;

  readonly listCandidates?: (
    input: IssueScopeTarget,
  ) => Effect.Effect<IssueCandidates, IssueTrackerError>;
}

export interface StandaloneIssueTrackerApi extends IssueTrackerApi {
  readonly standalone: StandaloneIssueTrackerDescriptor;
  readonly parseIssueUrl: (url: URL) => (IssueLink & { readonly workspace: string }) | null;
  readonly probeCredential: (token: string) => Effect.Effect<
    {
      readonly account: string;
      readonly workspace?: string | undefined;
      readonly scopes: ReadonlyArray<IssueTrackerScope>;
    },
    IssueTrackerError
  >;
}

export function isStandaloneIssueTracker(api: IssueTrackerApi): api is StandaloneIssueTrackerApi {
  return "standalone" in api;
}
