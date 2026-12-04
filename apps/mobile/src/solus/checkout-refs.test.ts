import { checkoutStatus, type GitRepositoryStatus } from "@solus/contracts/git-types";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { listCheckoutRefs } from "./checkout-refs";
import { checkoutVcsQueries } from "./checkout-git-queries";

const calls = vi.hoisted(() => ({
  gitRepositoryStatus: vi.fn(async (): Promise<GitRepositoryStatus> => ({
    hasCommits: true,
    primaryRemoteUrl: null,
    isRepository: true,
    primaryRemoteName: "origin",
    branch: "topic",
  })),
  gitBranchPage: vi.fn(async () => ({
    refs: [{ name: "feature", current: false, isDefault: false, remoteOnly: true }],
    isRepo: true, hasPrimaryRemote: true, totalCount: 5, nextCursor: 3,
  })),
  gitRefreshState: vi.fn<() => Promise<null>>(),
  worktreeBranches: vi.fn(async () => [
    { name: "work", isDefault: false, remoteOnly: false, worktreePath: "/other" },
    { name: "main", isDefault: true, remoteOnly: false },
    { name: "topic", isDefault: false, remoteOnly: false },
  ]),
}));
vi.mock("../state/mobile-host", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    mobileHost: Atom.family((id: string) => Atom.make(id === "modern" || id === "paged"
      ? { canPageGitBranches: id === "paged", canProjectCheckout: true, events: { subscribe: () => () => {} } }
      : null)),
  };
});
vi.mock("./runtime", () => {
  const changes = { subscribe: () => () => {} };
  return {
    solus: {
      account: { organizationId: "org", changes },
      sessionCache: { scope: () => "org" },
      connections: {
        state: () => ({ sessionGeneration: 1, readiness: "ready" }),
        connection: () => ({ api: calls, state: { readiness: "ready" } }),
        may: () => true,
        changes,
      },
    },
  };
});

it("shares the checkout read while the working tree scan is pending", async () => {
  const registry = AtomRegistry.make();
  const target = { environmentId: EnvironmentId.make("mac"), input: { cwd: "/repo" } };
  let finishScan!: (state: null) => void;
  calls.gitRepositoryStatus.mockClear();
  calls.gitRefreshState.mockImplementationOnce(() => new Promise(resolve => { finishScan = resolve; }));
  const detailed = executeAtomQuery(registry, checkoutVcsQueries.status(target));
  try {
    expect(await executeAtomQuery(registry, checkoutVcsQueries.branch(target))).toMatchObject({
      value: { isRepo: true, refName: "topic" },
    });
    expect(await executeAtomQuery(registry, listCheckoutRefs(target))).toMatchObject({
      value: { refs: [ { name: "topic", current: true }, { name: "main" }, { name: "work" } ] },
    });
    expect(calls.gitRepositoryStatus).toHaveBeenCalledTimes(1);
    expect(calls.gitRefreshState).toHaveBeenCalledTimes(1);
    finishScan(null);
    expect(await detailed).toMatchObject({ value: { isRepo: true, refName: "topic" } });
  } finally {
    registry.dispose();
  }
});
it("opens the Git status sheet with one request to a host with checkout projection", async () => {
  const registry = AtomRegistry.make();
  const target = { environmentId: EnvironmentId.make("modern"), input: { cwd: "/repo", includeDetails: false } };
  const repo = { isRepository: true, primaryRemoteName: "origin", branch: "topic", hasCommits: true, primaryRemoteUrl: null };
  calls.gitRepositoryStatus.mockClear().mockResolvedValueOnce({ ...repo, checkout: checkoutStatus(repo, null) });
  calls.gitRefreshState.mockClear();
  try {
    expect(await executeAtomQuery(registry, checkoutVcsQueries.status(target))).toMatchObject({ value: { refName: "topic" } });
    expect(calls.gitRepositoryStatus).toHaveBeenCalledExactlyOnceWith("/repo", { checkout: "summary" });
    expect(calls.gitRefreshState).not.toHaveBeenCalled();
  } finally {
    registry.dispose();
  }
});

it("serves search and remaining branch pages from one host read of the checkout", async () => {
  const registry = AtomRegistry.make();
  const environmentId = EnvironmentId.make("mac");
  const read = (input: { cursor?: number; query?: string }) =>
    executeAtomQuery(
      registry,
      listCheckoutRefs({ environmentId, input: { cwd: "/repo", limit: 1, ...input } }),
    );
  try {
    expect(await read({})).toMatchObject({
      value: { refs: [{ name: "topic", current: true }], nextCursor: 1 },
    });
    expect(await read({ cursor: 1 })).toMatchObject({
      value: { refs: [{ name: "main", isDefault: true }], nextCursor: 2 },
    });
    expect(await read({ query: "WORK" })).toMatchObject({
      value: { refs: [{ name: "work", worktreePath: "/other" }], nextCursor: null },
    });
    expect(calls.gitRepositoryStatus).toHaveBeenCalledTimes(1);
    expect(calls.worktreeBranches).toHaveBeenCalledTimes(1);
  } finally {
    registry.dispose();
  }
});

it("keeps non-ASCII whitespace when searching the selected checkout's refs", async () => {
  const registry = AtomRegistry.make();
  calls.worktreeBranches.mockResolvedValueOnce([
    { name: "topic", isDefault: false, remoteOnly: false },
    { name: "topic\u00a0", isDefault: false, remoteOnly: false },
  ]);
  try {
    expect(await executeAtomQuery(registry, listCheckoutRefs({
      environmentId: EnvironmentId.make("mac"),
      input: { cwd: "/repo", query: "\u00a0" },
    }))).toMatchObject({ value: { refs: [{ name: "topic\u00a0" }], totalCount: 1 } });
  } finally {
    registry.dispose();
  }
});

it("uses the host page without requesting the full branch list on a capable host", async () => {
  const registry = AtomRegistry.make();
  const input = { cwd: "/repo", query: "feature", cursor: 2, limit: 1, refKind: "remote" as const };
  calls.worktreeBranches.mockClear();
  const query = listCheckoutRefs({ environmentId: EnvironmentId.make("paged"), input });
  expect(await executeAtomQuery(registry, query)).toMatchObject({
    value: { refs: [{ name: "feature", isRemote: true }], totalCount: 5, nextCursor: 3 },
  });
  expect(calls.gitBranchPage).toHaveBeenCalledExactlyOnceWith(input);
  expect(calls.worktreeBranches).not.toHaveBeenCalled();
});
