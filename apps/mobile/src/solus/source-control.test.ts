import { hostQueryScope } from "../state/host-query-scope";
import { pullRequestListPagesFamily, pullRequestListPagesKey } from "./pr-list-cache";
import { commentOnIssue, labelPr, moveIssue, prFilesViewed, reviewPr, runPrAction, setPrFilesViewed, updateIssue } from "./source-control-actions";
import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, ProjectId, IssueTrackerKind } from "@t3tools/contracts";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { issueIdentity, issueTarget } from "../features/issues/issueParams";
import { canPerformPullRequestAction } from "../features/pull-requests/pullRequestActions";
import {
  prDiffContents, solusIssueActivity, solusIssueDetail, solusIssueList, solusPrDetail, solusPrDiff, solusPrList, solusPrStack,
} from "./source-control";

const host = vi.hoisted(() => ({
  listProjects: vi.fn(async () => [
    { path: "/repo", folderName: "App", repositoryKey: "github.com/team/app" },
    { path: "/other", folderName: "Other", repositoryKey: "github.com/team/other" },
  ]),
  prListProjects: vi.fn(),
  // The host's spelling of the project remote differs from `baseRepo` on purpose.
  prRepository: vi.fn(async (_ctx: { projectRoot: string }) => ({ host: "github.com", owner: "Team", repo: "App" })),
  prGetDetail: vi.fn(),
  prUpdateLifecycle: vi.fn(),
  prGetOverview: vi.fn(),
  prGetStack: vi.fn(),
  prEnableStackAutoMerge: vi.fn(),
  prDisableStackAutoMerge: vi.fn(),
  prChecks: vi.fn(),
  prPendingWorkflowRuns: vi.fn(),
  prApproveWorkflowRuns: vi.fn(),
  prViewedFiles: vi.fn(),
  prSetFilesViewed: vi.fn(),
  prSetLabels: vi.fn(),
  prSubmitReview: vi.fn(),
  prOpenReview: vi.fn(),
  prGetDiff: vi.fn(),
  prGetDiffFileContents: vi.fn(),
  issuesUpdate: vi.fn(),
  issuesComment: vi.fn(),
  issuesMove: vi.fn(),
  generation: 1,
  accountScope: "account",
  readiness: "ready",
  allowed: true,
  changes: new Set<() => void>(),
  providerViewer: vi.fn(async () => ({ login: "reader" })),
  issuesGet: vi.fn(),
  issuesResolve: vi.fn(),
  issuesSearch: vi.fn(),
  issuesList: vi.fn(),
}));
vi.mock("./runtime", async () => {
  const { OfflineCache, memoryOfflineCacheDatabase } =
    await import("@solus/client-core/offline-cache");
  return {
    solus: {
      account: { changes: { subscribe: () => () => {} } },
      sessionCache: { scope: () => host.accountScope },
      offlineCache: new OfflineCache(memoryOfflineCacheDatabase()),
      connections: {
        changes: {
          subscribe(listener: () => void) {
            host.changes.add(listener);
            return () => host.changes.delete(listener);
          },
        },
        state: () => ({ sessionGeneration: host.generation, readiness: host.readiness }),
        readiness: () => ({ readiness: host.readiness }),
        may: () => host.allowed,
        connection: () => ({ state: { readiness: host.readiness }, api: host }),
      },
      personal: {
        current: () => ({ issueSources: [{ kind: "github-repo", owner: "team", repo: "app" }] }),
      },
      pullRequests: {
        context: (projectRoot: string) => ({ projectRoot }),
        repository: (_hostId: string, projectRoot: string) => host.prRepository({ projectRoot }),
      },
      threads: { projects: () => [] },
    },
  };
});
const environmentId = EnvironmentId.make("mac");

it("continues only the repository that returned a cursor, even when another project failed", async () => {
  host.prListProjects
    .mockResolvedValueOnce([
      {
        projectRoot: "/repo",
        page: { items: [], page: 1, hasMore: true, cursor: "provider-token" },
      },
      { projectRoot: "/other", error: "Offline" },
    ])
    .mockResolvedValueOnce([]);
  const registry = AtomRegistry.make();
  try {
    const result = await executeAtomQuery(
      registry,
      solusPrList({ environmentId, input: { state: "open" } }),
    );
    expect(host.prListProjects.mock.calls[0]?.[3]).toEqual([]);
    expect(result._tag).toBe("Success");
    if (result._tag !== "Success") throw new Error("PR list failed");
    expect(result.value.errors[0]?.message).toBe("Offline");
    expect(result.value.viewers["github.com"]).toBe("reader");
    await executeAtomQuery(
      registry,
      solusPrList({ environmentId, input: { state: "open", cursors: result.value.nextCursors } }),
    );
    expect(host.prListProjects.mock.lastCall?.slice(1)).toEqual([
      ["/repo"],
      { state: "open" },
      [{ projectRoot: "/repo", page: 2, cursor: "provider-token" }],
    ]);
  } finally {
    registry.dispose();
  }
});

it("shows saved PR rows on reconnect and during a live refresh, only in the scope that read them", async () => {
  const target = { environmentId, input: { state: "open" as const, query: "cache-test" } };
  const source = solusPrList(target);
  const listing = (title: string) => [
    {
      projectRoot: "/repo",
      page: {
        page: 1,
        hasMore: false,
        items: [
          {
            number: 7,
            title,
            url: "https://github.com/team/app/pull/7",
            baseRepo: { owner: "team", repo: "app", host: "github.com" },
            headRef: "fix",
            baseRef: "main",
            state: "open",
            draft: false,
            labels: [],
            additions: 3,
            deletions: 1,
            createdAt: "2026-11-20T00:00:00Z",
            updatedAt: "2026-11-21T00:00:00Z",
          },
        ],
      },
    },
  ];
  host.prListProjects.mockResolvedValueOnce(listing("Saved title"));
  const first = AtomRegistry.make();
  try {
    expect(await executeAtomQuery(first, source)).toMatchObject({
      _tag: "Success",
      value: { entries: [{ title: "Saved title" }] },
    });
  } finally {
    first.dispose();
  }
  const opened = AtomRegistry.make();
  try {
    host.generation++;
    host.readiness = "reconnecting";
    const calls = host.prListProjects.mock.calls.length;
    expect(await executeAtomQuery(opened, source)).toMatchObject({
      _tag: "Success",
      value: { entries: [{ title: "Saved title", additions: 3 }] },
    });
    expect(host.prListProjects).toHaveBeenCalledTimes(calls);
    host.readiness = "unreachable";
    host.accountScope = "other organization";
    const other = solusPrList({ ...target, scope: hostQueryScope(environmentId) });
    expect((await executeAtomQuery(opened, other))._tag).toBe("Failure");
    expect(AsyncResult.value(opened.get(other))._tag).toBe("None");
    host.accountScope = "account";
    host.readiness = "refused";
    const refused = solusPrList({ ...target, scope: hostQueryScope(environmentId) });
    expect((await executeAtomQuery(opened, refused))._tag).toBe("Failure");
    expect(AsyncResult.value(opened.get(refused))._tag).toBe("None");
  } finally {
    opened.dispose();
    host.accountScope = "account";
    host.readiness = "ready";
  }

  const live = AtomRegistry.make();
  const started = Promise.withResolvers<void>();
  const refreshed = Promise.withResolvers<ReturnType<typeof listing>>();
  host.prListProjects.mockImplementationOnce(() => {
    started.resolve();
    return refreshed.promise;
  });
  try {
    live.mount(source);
    const settled = executeAtomQuery(live, source);
    await started.promise;
    expect(live.get(source)).toMatchObject({
      _tag: "Success",
      waiting: true,
      value: { entries: [{ title: "Saved title" }] },
    });
    refreshed.resolve(listing("New title"));
    expect(await settled).toMatchObject({
      _tag: "Success",
      waiting: false,
      value: { entries: [{ title: "New title" }] },
    });
    host.allowed = false;
    for (const listener of [...host.changes]) listener();
    expect((await executeAtomQuery(live, source))._tag).toBe("Failure");
    expect(AsyncResult.value(live.get(source))._tag).toBe("None");
  } finally {
    host.allowed = true;
    live.dispose();
  }
});

it("reads service desk audiences and sends the selected audience through the scoped Solus host", async () => {
  const task = {
    id: "jira:site:1007",
    kind: "issue",
    providerId: "jira",
    reference: "HELP-7",
    placements: [],
    writableFields: ["title"],
    title: "Help request",
    body: "",
    url: "https://acme.atlassian.net/browse/HELP-7",
    state: { name: "Open", category: "open" },
    updatedAt: 1700000000000,
    labels: [],
  };
  const reply = {
    task,
    commentAudiences: true,
    comments: [{ id: "note", body: "Internal", audience: "internal", createdAt: task.updatedAt }],
  };
  host.issuesGet.mockResolvedValueOnce(reply).mockResolvedValueOnce(reply).mockResolvedValueOnce(reply);
  host.issuesComment.mockRejectedValueOnce(new Error("Jira refused the comment")).mockResolvedValueOnce(reply);
  const target = issueTarget({
    environmentId,
    projectId: "~",
    tracker: "jira",
    host: "acme.atlassian.net",
    scope: "jira",
    issueKey: "HELP-7",
    solusTaskId: task.id,
  });
  const registry = AtomRegistry.make();
  try {
    const detail = await executeAtomQuery(registry, solusIssueDetail(target));
    expect(detail).toMatchObject({
      _tag: "Success",
      value: {
        providerTaskId: task.id,
        capabilities: { comment: true, commentAudiences: true },
        viewerPermissions: { comment: true },
        comments: [{ id: "note", internal: true }],
      },
    });
    const comment = {
      ...target, input: { ...target.input, body: "Private text", audience: "internal" as const },
    };
    expect(await runAtomCommand(registry, commentOnIssue, comment, { reportFailure: false }))
      .toMatchObject({ _tag: "Failure", cause: expect.anything() });
    expect(await runAtomCommand(registry, commentOnIssue, comment, { reportFailure: false }))
      .toMatchObject({ _tag: "Success" });
    expect(host.issuesComment).toHaveBeenCalledWith(task.id, { draft: { body: "Private text", audience: "internal" } });
  } finally {
    registry.dispose();
  }
});

it("opens a provider search result by its Solus task id even if it is outside the host sidebar", async () => {
  const task = {
    id: "github:node42",
    kind: "issue",
    providerId: "github",
    writableFields: [],
    title: "Crash",
    body: "Steps to reproduce",
    url: "https://github.com/team/app/issues/42",
    state: { name: "Open", category: "open" },
    updatedAt: 1700000000000,
    labels: ["bug"],
  };
  host.issuesSearch.mockResolvedValueOnce([task]);
  host.issuesGet.mockResolvedValueOnce({ task, comments: [] });
  const registry = AtomRegistry.make();
  try {
    const list = await executeAtomQuery(
      registry,
      solusIssueList({
        environmentId,
        input: { state: "open", query: "Crash", involvement: "assigned" },
      }),
    );
    if (list._tag !== "Success") throw new Error("Task search failed");
    expect(list.value.entries[0]).toMatchObject({ key: "42", solusTaskId: task.id });
    expect(host.issuesSearch.mock.lastCall?.slice(1)).toEqual(["Crash", "assigned"]);
    const detail = await executeAtomQuery(
      registry,
      solusIssueDetail({
        environmentId,
        input: {
          projectId: ProjectId.make("/repo"),
          tracker: IssueTrackerKind.make("github"),
          host: "github.com",
          scope: "team/app",
          key: "42",
          taskId: task.id,
        },
      }),
    );
    expect(detail).toMatchObject({
      _tag: "Success",
      value: { title: "Crash", body: "Steps to reproduce" },
    });
    expect(host.issuesList).not.toHaveBeenCalled();
  } finally {
    registry.dispose();
  }
});

it("shows named GitHub statuses and sends the picked status ID through the selected host", async () => {
  const task = {
    id: "github:planning42",
    kind: "issue",
    providerId: "github",
    writableFields: [],
    title: "Crash",
    body: "Steps to reproduce",
    url: "https://github.com/team/app/issues/42",
    state: { id: "PS_backlog", name: "Backlog", category: "open" },
    updatedAt: 1700000000000,
    labels: [],
  };
  const columns = [
    { id: "PS_backlog", name: "Backlog", category: "open" },
    { id: "PS_review", name: "In review", category: "active" },
  ];
  const target = {
    environmentId,
    input: {
      projectId: ProjectId.make("/repo"),
      tracker: IssueTrackerKind.make("github"),
      host: "github.com",
      scope: "team/app",
      key: "42",
      taskId: task.id,
    },
  };
  const detail = { task, comments: [], statusOptions: { columns, canSetStatus: true } };
  host.issuesGet.mockResolvedValueOnce(detail).mockResolvedValueOnce(detail)
    .mockResolvedValue({ ...detail, statusOptions: { columns, canSetStatus: false } });
  host.issuesSearch.mockResolvedValueOnce([task]);
  host.issuesMove.mockClear();
  const registry = AtomRegistry.make();
  try {
    expect(await executeAtomQuery(registry, solusIssueList({
      environmentId, input: { state: "open", query: "Planning filter" },
    }))).toMatchObject({ _tag: "Success", value: { entries: [{ solusPlanningStatus: "Backlog" }] } });
    expect(await executeAtomQuery(registry, solusIssueDetail(target))).toMatchObject({
      _tag: "Success",
      value: { writable: true, states: [{ name: "Backlog" }, { name: "In review" }], viewerPermissions: { setState: true } },
    });
    const move = { ...target, input: { ...target.input, state: "In review" } };
    expect(await runAtomCommand(registry, moveIssue, move, quiet)).toMatchObject({ _tag: "Success" });
    expect(host.issuesMove).toHaveBeenCalledWith(task.id, { statusId: "PS_review" });
    expect(await runAtomCommand(registry, moveIssue, move, quiet)).toMatchObject({ _tag: "Failure" });
    expect(host.issuesMove).toHaveBeenCalledTimes(1);
  } finally {
    host.issuesGet.mockReset();
    registry.dispose();
  }
});

const pullRequest = {
  projectId: ProjectId.make("/repo"),
  repository: "team/app",
  number: 7,
  host: "github.com",
};
const pr = {
  baseRepo: { owner: "team", repo: "app", host: "github.com" },
  headSha: "reviewed",
  labels: [{ name: "keep" }],
};
const quiet = { reportFailure: false };
/** The pull request the calls name: the host's repository answer and the number. */
const hostPr = { repo: { host: "github.com", owner: "Team", repo: "App" }, number: 7 };

it("lists both scoped checkouts and opens an uncataloged checkout on the same Solus host", async () => {
  const checkout = ProjectId.make("/workspace/api");
  const apiRepo = { host: "github.com", owner: "team", repo: "api" };
  const overview = {
    ...pr, number: 7, title: "API update", url: "https://github.com/team/api/pull/7",
    baseRepo: apiRepo, state: "open", draft: false, headRef: "fix", baseRef: "main",
    additions: 1, deletions: 0, createdAt: "2026-11-20T00:00:00Z", updatedAt: "2026-11-21T00:00:00Z",
    capabilities: { actions: [], mergeMethods: [] },
    viewerPermissions: { actions: [] },
  };
  host.prRepository.mockResolvedValueOnce(apiRepo).mockResolvedValueOnce(apiRepo);
  host.prListProjects.mockResolvedValueOnce([
    { projectRoot: "/repo", page: { items: [{ ...overview, baseRepo: pr.baseRepo }], page: 1, hasMore: false } },
    { projectRoot: checkout, page: { items: [overview], page: 1, hasMore: false } },
  ]);
  host.prGetOverview.mockResolvedValueOnce({ pullRequest: overview, reviewers: [] });
  host.prChecks.mockResolvedValueOnce({ checks: [] });
  const registry = AtomRegistry.make();
  try {
    const result = await executeAtomQuery(registry, solusPrList({
      environmentId,
      input: { state: "open", projectIds: [pullRequest.projectId, checkout] },
    }));
    expect(host.prListProjects.mock.lastCall?.[1]).toEqual(["/repo", checkout]);
    expect(result).toMatchObject({ _tag: "Success", value: { entries: [
      { projectId: "/repo", repository: "team/app", number: 7 },
      { projectId: checkout, repository: "team/api", number: 7 },
    ] } });
    if (result._tag !== "Success") throw new Error("PR list failed");
    const detail = await executeAtomQuery(registry, solusPrDetail({
      environmentId,
      input: result.value.entries[1]!,
    }));
    expect(detail).toMatchObject({ _tag: "Success", value: { title: "API update" } });
    expect(host.prGetOverview).toHaveBeenLastCalledWith({ repo: apiRepo, number: 7 }, { includeCommits: false });
  } finally {
    registry.dispose();
  }
});

it("loads the PR summary with reviewers and leaves commits to Activity", async () => {
  const registry = AtomRegistry.make();
  host.prGetOverview.mockResolvedValueOnce({
    pullRequest: {
      ...pr, number: 7, title: "Keep summary fast", url: "https://github.com/team/app/pull/7",
      state: "open", autoMergeEnabled: true, autoMergeMethod: "squash",
      capabilities: { actions: ["merge", "merge-stack", "enable-stack-auto-merge"], mergeMethods: ["squash"] },
      viewerPermissions: { actions: ["merge", "enable-stack-auto-merge"] },
    },
    reviewers: [{ login: "reviewer" }],
    commits: [],
  });
  host.prChecks.mockResolvedValueOnce({ checks: [] });
  try {
    const result = await executeAtomQuery(registry, solusPrDetail({ environmentId, input: pullRequest }));
    expect(result).toMatchObject({
      _tag: "Success",
      value: {
        title: "Keep summary fast", reviewers: [{ login: "reviewer" }],
        autoMergeEnabled: true, autoMergeMethod: "squash",
        capabilities: { stackActions: true, stackAutoMerge: true, mergeMethods: ["squash"] },
      },
    });
    expect(host.prGetOverview).toHaveBeenCalledWith(hostPr, { includeCommits: false });
    expect(host.prChecks).toHaveBeenCalledWith(hostPr.repo, [7]);
  } finally {
    registry.dispose();
  }
});

it.each([
  ["reviewed", 1],
  ["older", undefined],
])("shows the workflow approval count only for the PR head (%s)", async (headSha, count) => {
  const registry = AtomRegistry.make();
  host.prGetOverview.mockResolvedValueOnce({
    pullRequest: {
      ...pr, number: 7, title: "Waiting for CI", url: "https://github.com/team/app/pull/7",
      state: "open", headRepo: { owner: "team", repo: "app", isFork: false },
      capabilities: { actions: ["approve-workflows"], mergeMethods: [] },
      viewerPermissions: { actions: ["approve-workflows"] },
    },
    reviewers: [],
  });
  host.prChecks.mockResolvedValueOnce({ checks: [] });
  host.prPendingWorkflowRuns.mockResolvedValueOnce({ headSha, runs: [{ id: 1, name: "CI", url: null }] });
  try {
    const result = await executeAtomQuery(registry, solusPrDetail({ environmentId, input: pullRequest }));
    expect(result).toMatchObject({
      _tag: "Success",
      value: {
        capabilities: { actions: ["approve-workflows"] },
        viewerPermissions: { actions: ["approve-workflows"] },
      },
    });
    if (result._tag !== "Success") throw new Error("PR detail failed");
    expect(result.value.workflowApprovalsRequired).toBe(count);
    expect(canPerformPullRequestAction(result.value, "approve-workflows")).toBe(count === 1);
    expect(host.prPendingWorkflowRuns).toHaveBeenLastCalledWith(hostPr);
  } finally {
    registry.dispose();
    host.prPendingWorkflowRuns.mockReset();
  }
});

it("passes the head shown in the workflow approval prompt to the host", async () => {
  const registry = AtomRegistry.make();
  const target = { environmentId, input: { ...pullRequest, action: "approve-workflows" as const } };
  host.prApproveWorkflowRuns.mockClear().mockResolvedValueOnce({ approved: 1 });
  host.prGetDetail.mockResolvedValueOnce(pr).mockResolvedValueOnce(pr);
  try {
    expect(await runAtomCommand(registry, runPrAction, target, quiet)).toMatchObject({ _tag: "Failure" });
    expect(host.prApproveWorkflowRuns).not.toHaveBeenCalled();
    const shown = { ...target, input: { ...target.input, expectedHeadSha: "shown-head" } };
    expect(await runAtomCommand(registry, runPrAction, shown, quiet)).toMatchObject({ _tag: "Success" });
    expect(host.prApproveWorkflowRuns).toHaveBeenCalledExactlyOnceWith(hostPr, "shown-head");
  } finally {
    registry.dispose();
    host.prApproveWorkflowRuns.mockReset();
  }
});

it("applies a label change to the current host labels", async () => {
  const registry = AtomRegistry.make();
  try {
    host.prGetDetail.mockResolvedValueOnce(pr);
    const result = await runAtomCommand(
      registry,
      labelPr,
      { environmentId, input: { ...pullRequest, labels: ["bug"], applied: true } },
      quiet,
    );
    expect(result._tag).toBe("Success");
    expect(host.prSetLabels).toHaveBeenCalledWith(hostPr, ["keep", "bug"]);
  } finally {
    registry.dispose();
  }
});

it("reads and changes the viewer's file marks through the selected host", async () => {
  const registry = AtomRegistry.make();
  host.prViewedFiles.mockResolvedValueOnce({
    files: [{ path: "one.ts", state: "viewed" }],
    complete: false,
  });
  try {
    expect(await executeAtomQuery(registry, prFilesViewed({ environmentId, input: pullRequest })))
      .toMatchObject({ value: { files: [{ path: "one.ts", state: "viewed" }], truncated: true } });
    expect(host.prViewedFiles).toHaveBeenCalledWith(hostPr);
    host.prGetDetail.mockResolvedValueOnce(pr).mockResolvedValueOnce({ ...pr, headSha: "new" });
    const input = {
      ...pullRequest,
      expectedHeadSha: pr.headSha,
      files: [{ path: "one.ts", viewed: false }],
    };
    expect(await runAtomCommand(registry, setPrFilesViewed, { environmentId, input }, quiet))
      .toMatchObject({ _tag: "Success" });
    expect(await runAtomCommand(registry, setPrFilesViewed, { environmentId, input }, quiet))
      .toMatchObject({ _tag: "Failure" });
    expect(host.prSetFilesViewed.mock.calls).toEqual([[hostPr, input.files]]);
  } finally {
    registry.dispose();
  }
});

it("posts a review against the selected revision and keeps deleted lines on the left", async () => {
  const registry = AtomRegistry.make();
  const input = {
    ...pullRequest,
    headSha: "reviewed",
    verdict: "request-changes" as const,
    body: "Please revise",
    comments: [
      {
        path: "a.ts",
        body: "Keep this",
        position: { kind: "deleted" as const, oldLine: 8 },
        startPosition: { kind: "context" as const, oldLine: 6, newLine: 2, side: "left" as const },
      },
    ],
  };
  try {
    host.prGetDetail.mockResolvedValueOnce(pr).mockResolvedValueOnce({ ...pr, headSha: "pushed" });
    expect((await runAtomCommand(registry, reviewPr, { environmentId, input }, quiet))._tag).toBe(
      "Success",
    );
    // The project checkout keeps the review checkpoint.
    expect(host.prSubmitReview).toHaveBeenCalledWith(
      hostPr,
      {
        commitId: "reviewed",
        event: "REQUEST_CHANGES",
        body: "Please revise",
        comments: [{ path: "a.ts", body: "Keep this", side: "LEFT", line: 8, startLine: 6 }],
      },
      { projectRoot: "/repo" },
    );
    expect((await runAtomCommand(registry, reviewPr, { environmentId, input }, quiet))._tag).toBe(
      "Failure",
    );
    host.prGetDetail.mockResolvedValueOnce(pr);
    const crossSideRange = {
      ...input,
      comments: input.comments.map((comment) => ({
        ...comment,
        startPosition: { kind: "added" as const, newLine: 6 },
      })),
    };
    const crossSideResult = await runAtomCommand(
      registry,
      reviewPr,
      { environmentId, input: crossSideRange },
      quiet,
    );
    expect(crossSideResult._tag).toBe("Failure");
    expect(host.prSubmitReview).toHaveBeenCalledTimes(1);
  } finally {
    registry.dispose();
  }
});

it("does not send a queued write after the host connection changes during its read", async () => {
  const registry = AtomRegistry.make();
  try {
    host.prGetDetail.mockImplementationOnce(async () => {
      host.generation++;
      return pr;
    });
    host.prSetLabels.mockClear();
    const result = await runAtomCommand(
      registry,
      labelPr,
      { environmentId, input: { ...pullRequest, labels: ["bug"], applied: false } },
      quiet,
    );
    expect(result._tag).toBe("Failure");
    expect(host.prSetLabels).not.toHaveBeenCalled();
  } finally {
    registry.dispose();
  }
});

it("requests the withheld patch from the host at the revision on screen", async () => {
  const registry = AtomRegistry.make();
  try {
    host.prOpenReview.mockResolvedValueOnce({
      ...pr.baseRepo,
      headSha: "reviewed",
      baseSha: "base",
    });
    const patch = { patch: "file patch", truncated: false, nextCursor: null };
    host.prGetDiff.mockResolvedValueOnce(patch);
    const result = await executeAtomQuery(
      registry,
      solusPrDiff({
        environmentId,
        input: { ...pullRequest, expectedHead: "reviewed", path: "large.ts" },
      }),
    );
    expect(result).toMatchObject({ _tag: "Success", value: patch });
    expect(host.prGetDiff).toHaveBeenLastCalledWith({
      ...hostPr,
      baseSha: "base",
      headSha: "reviewed",
      path: "large.ts",
    });
  } finally {
    registry.dispose();
  }
});

it("reads both sides of a renamed review file from the revision shown", async () => {
  const registry = AtomRegistry.make();
  try {
    host.prOpenReview.mockResolvedValueOnce({
      ...pr.baseRepo,
      headSha: "reviewed",
      baseSha: "base",
    });
    host.prGetDiffFileContents.mockResolvedValueOnce({ oldContents: "old", newContents: "new" });
    const result = await executeAtomQuery(
      registry,
      prDiffContents({
        environmentId,
        input: {
          ...pullRequest,
          expectedHead: "reviewed",
          oldPath: "old.ts",
          newPath: "new.ts",
          changeType: "rename-changed",
        },
      }),
    );
    expect(result).toMatchObject({
      _tag: "Success",
      value: { oldContents: "old", newContents: "new" },
    });
    expect(host.prOpenReview).toHaveBeenLastCalledWith(hostPr);
    expect(host.prGetDiffFileContents.mock.lastCall?.[0]).toMatchObject({
      ...hostPr,
      baseSha: "base",
      headSha: "reviewed",
      oldPath: "old.ts",
      newPath: "new.ts",
    });
  } finally {
    registry.dispose();
  }
});

it("opens a pasted issue URL before provider activity loads and keeps the issue read-only", async () => {
  const registry = AtomRegistry.make();
  const issueUrl = "https://github.com/team/other/issues/42";
  const taskId = "github:outside42";
  const previousReads = host.issuesGet.mock.calls.length;
  host.issuesResolve.mockResolvedValueOnce({
    details: {
      task: {
        id: taskId,
        kind: "issue",
        providerId: "github",
        title: "External issue",
        body: "Issue description",
        url: issueUrl,
        state: { name: "Open", category: "open" },
        updatedAt: 1700000000000,
        labels: [],
        writableFields: ["title", "body", "labels", "assignee"],
      },
      comments: [{ id: "1", body: "A comment", createdAt: 1700000000000 }],
      statusOptions: {
        canSetStatus: true,
        columns: [{ id: "PS_review", name: "In review", category: "active" }],
      },
    },
    readOnly: true,
  });
  host.issuesGet.mockResolvedValueOnce({
    comments: [{ id: "old", providerCommentId: "GH_old", taskId, body: "An earlier comment", createdAt: 1690000000000 }],
    events: [{
      id: "2", actor: "reader", text: "added a commit that references this issue", at: 1700000000000,
      link: { label: "Fix issue (8a81adf)", url: "https://github.com/team/other/commit/8a81adf" },
    }],
    historyCursor: "older-activity",
    pullRequests: [{
      url: "https://github.com/team/other/pull/12",
      number: 12,
      title: "Fix the issue",
      state: "open",
      closesIssue: true,
    }],
  });
  try {
    const result = await executeAtomQuery(
      registry,
      solusIssueDetail(issueTarget({
        environmentId,
        projectId: "~",
        tracker: "external",
        scope: "github.com",
        issueKey: issueUrl,
        issueUrl,
      })),
    );
    expect(host.issuesResolve).toHaveBeenCalledWith(issueUrl, { detailsOnly: true });
    expect(host.issuesGet.mock.calls).toHaveLength(previousReads);
    expect(result).toMatchObject({
      _tag: "Success",
      value: {
        displayKey: "#42",
        scope: "team/other",
        body: "Issue description",
        comments: [{ body: "A comment" }],
        events: [],
        providerTaskId: taskId,
        writable: false,
        writableFields: [],
        viewerPermissions: { edit: false, comment: false, labels: false, assignees: false, setState: false },
        states: [],
      },
    });
    const activity = await executeAtomQuery(
      registry,
      solusIssueActivity({ environmentId, input: { taskId } }),
    );
    expect(host.issuesGet.mock.lastCall).toEqual([taskId, { section: "provider" }]);
    expect(activity).toMatchObject({
      _tag: "Success",
      value: {
        events: [{ providerLink: { label: "Fix issue (8a81adf)", url: "https://github.com/team/other/commit/8a81adf" } }],
        providerComments: [{ id: "GH_old", body: "An earlier comment" }],
        historyCursor: "older-activity",
        providerPullRequests: [{ repository: "team/other", number: 12, closesIssue: true }],
      },
    });
  } finally {
    registry.dispose();
  }
});

it("preserves the task identity in edit sheets and updates only the selected field", async () => {
  const registry = AtomRegistry.make();
  const task = {
    id: "github:42",
    kind: "issue",
    providerId: "github",
    title: "Old",
    url: "https://github.com/team/app/issues/42",
    state: { name: "Open", category: "open" },
    updatedAt: 1700000000000,
    labels: [],
    writableFields: ["body"],
  };
  try {
    const params = {
      environmentId,
      projectId: "/repo",
      tracker: "github",
      host: "github.com",
      scope: "team/app",
      issueKey: "42",
      solusTaskId: task.id,
    };
    const target = issueTarget(issueIdentity(params));
    expect(target.input.taskId).toBe(task.id);
    host.issuesGet
      .mockResolvedValueOnce({ task })
      .mockResolvedValueOnce({ task: { ...task, url: "https://github.com/team/other/issues/42" } });
    const input = { ...target.input, body: "" };
    expect(
      (await runAtomCommand(registry, updateIssue, { environmentId, input }, quiet))._tag,
    ).toBe("Success");
    expect(host.issuesUpdate).toHaveBeenCalledWith(task.id, { body: "" });
    expect(
      (await runAtomCommand(registry, updateIssue, { environmentId, input }, quiet))._tag,
    ).toBe("Failure");
    expect(host.issuesUpdate).toHaveBeenCalledTimes(1);
  } finally {
    registry.dispose();
  }
});

it("uses the selected host and pins the native stack heads for mobile auto-merge", async () => {
  const input = { projectId: ProjectId.make("/repo"), repository: "Team/App", host: "github.com", number: 8 };
  const repo = { host: "github.com", owner: "Team", repo: "App" };
  host.prGetDetail.mockResolvedValue({ baseRepo: repo, headSha: "second" });
  host.prGetStack.mockResolvedValue({
    number: 10, url: "https://github.com/Team/App/stacks/10", base: "main",
    layers: [
      { number: 7, title: "First", state: "open", draft: false, headRef: "first-branch", headSha: "first" },
      { number: 8, title: "Second", state: "open", draft: false, headRef: "second-branch", headSha: "second" },
    ],
  });
  const registry = AtomRegistry.make();
  try {
    const stack = await executeAtomQuery(registry, solusPrStack({ environmentId, input }));
    if (stack._tag !== "Success" || !stack.value) throw new Error("Expected a stack from the selected host");
    expect(stack.value.layers.map((layer) => layer.headBranch)).toEqual(["first-branch", "second-branch"]);
    const expectedHeads = stack.value.layers.map((layer) => ({ number: layer.number, headSha: layer.headSha! }));
    const armed = await runAtomCommand(registry, runPrAction, { environmentId, input: {
      ...input, action: "enable-auto-merge", stackNumber: stack.value.number,
      expectedStackHeads: expectedHeads, mergeMethod: "squash",
    } });
    expect(armed._tag).toBe("Success");
    expect(host.prEnableStackAutoMerge).toHaveBeenLastCalledWith({ repo, number: 8, stackNumber: 10, expectedHeads, method: "squash" });
    const cancelled = await runAtomCommand(registry, runPrAction, { environmentId, input: {
      ...input, action: "disable-auto-merge", stackNumber: 10,
    } });
    expect(cancelled._tag).toBe("Success");
    expect(host.prDisableStackAutoMerge).toHaveBeenLastCalledWith({ repo, number: 8 }, 10);
  } finally {
    registry.dispose();
  }
});

it("continues an issue scope from the same host task snapshot", async () => {
  const task = (number: number) => ({
    id: `github:${number}`, kind: "issue", providerId: "github",
    title: `Crash ${number}`, url: `https://github.com/team/app/issues/${number}`,
    state: { name: "Open", category: "open" },
    updatedAt: 1700000000000, labels: [],
  });
  host.issuesSearch.mockClear().mockResolvedValueOnce([task(2), task(1), task(3)]);
  const registry = AtomRegistry.make();
  const target = { environmentId, input: { state: "open" as const, query: "Crash", limit: 2 } };
  try {
    const first = await executeAtomQuery(registry, solusIssueList(target));
    if (first._tag !== "Success") throw new Error("Cannot read the first page");
    expect(first.value.entries.map(({ key }) => key)).toEqual(["3", "2"]);
    expect(Object.keys(first.value.nextCursors)).toHaveLength(1);
    const next = await executeAtomQuery(registry, solusIssueList({
      ...target, input: { ...target.input, cursors: first.value.nextCursors },
    }));
    expect(next).toMatchObject({ value: { entries: [{ key: "1" }], nextCursors: {} } });
    expect(host.issuesSearch).toHaveBeenCalledTimes(1);
  } finally {
    registry.dispose();
  }
});

it("uses the host lifecycle reply to remove a closed PR from the held open list", async () => {
  const registry = AtomRegistry.make();
  const target = { environmentId, input: { state: "open" as const } };
  const openPr = {
    ...pr, number: 7, title: "Example", url: "https://github.com/team/app/pull/7",
    state: "open", draft: false, headRef: "topic", baseRef: "main",
    updatedAt: "2026-01-01T00:00:00.000Z", createdAt: "2026-01-01T00:00:00.000Z",
  };
  host.prListProjects.mockReset().mockResolvedValueOnce([
    { projectRoot: "/repo", page: { items: [openPr], page: 1, hasMore: false } },
  ]);
  host.prGetDetail.mockResolvedValueOnce(pr);
  host.prUpdateLifecycle.mockResolvedValueOnce({ ...openPr, state: "closed" });
  try {
    const first = await executeAtomQuery(registry, solusPrList(target));
    expect(first).toMatchObject({ value: { entries: [{ number: pullRequest.number }] } });
    const held = pullRequestListPagesFamily(pullRequestListPagesKey(target));
    registry.mount(held);
    expect(await runAtomCommand(registry, runPrAction, {
      environmentId, input: { ...pullRequest, action: "close" },
    }, quiet)).toMatchObject({ value: { state: "closed" } });
    expect(registry.get(held)?.entries).toEqual([]);
  } finally {
    registry.dispose();
  }
});

it("applies the T3 PR filters on the host before it chooses a page", async () => {
  host.prListProjects.mockReset().mockResolvedValueOnce([]);
  const registry = AtomRegistry.make();
  try {
    const input = {
      state: "open" as const,
      involvement: "reviewing" as const,
      filters: { draft: "hide" as const, labels: [["needs review", "bug"]] },
    };
    expect((await executeAtomQuery(registry, solusPrList({ environmentId, input })))._tag).toBe("Success");
    expect(host.prListProjects.mock.lastCall?.[2]).toEqual({
      state: "open", query: 'review-involves:@me draft:false label:"needs review","bug"',
    });
  } finally {
    registry.dispose();
  }
});
