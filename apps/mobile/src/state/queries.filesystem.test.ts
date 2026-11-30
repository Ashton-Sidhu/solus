import { EnvironmentId } from "@t3tools/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  access: { accountKey: "account", canReadFiles: false, isPending: true, error: null as string | null },
  otherFolders: "",
  folderReads: vi.fn(),
  searchAtom: {},
  searchRequests: vi.fn(),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useCallback: <A>(callback: A) => callback,
  useEffect: () => {},
  useMemo: <A>(factory: () => A) => factory(),
  useState: <A>(value: A) => [value, vi.fn()],
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  return { ...gt, useGT: () => gt.mFallback, useMessages: () => gt.mFallback };
});
vi.mock("../solus/use-checkout-files", () => ({ useCheckoutAccess: () => state.access }));
vi.mock("../solus/use-session-controller", () => ({
  useSearchFolders: (params: unknown) => {
    state.folderReads(params);
    return state.otherFolders;
  },
}));
vi.mock("../solus/checkout-files", () => ({
  searchFiles: (target: unknown) => {
    state.searchRequests(target);
    return state.searchAtom;
  },
}));
vi.mock("./pull-requests", () => ({ composerPullRequests: {} }));
vi.mock("./atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("./orchestration", () => ({ orchestrationEnvironment: {} }));
vi.mock("./threads", () => ({ useEnvironmentThread: vi.fn() }));
vi.mock("./vcs", () => ({ vcsEnvironment: {} }));
vi.mock("./query", () => ({
  useEnvironmentQuery: (atom: unknown) => ({
    data: atom === state.searchAtom ? { entries: [{ path: "src/index.ts", kind: "file" }] } : null,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  }),
}));

import { useComposerPathSearch } from "./queries";

const target = {
  environmentId: EnvironmentId.make("test-environment"),
  cwd: "/repo",
  query: "src",
};

beforeEach(() => {
  state.access = { accountKey: "account", canReadFiles: true, isPending: false, error: null };
  state.otherFolders = "";
  state.folderReads.mockClear();
  state.searchRequests.mockClear();
});

it("keeps a file search pending until host file access is known, then shows matches", () => {
  state.access = { accountKey: "account", canReadFiles: false, isPending: true, error: null };
  expect(useComposerPathSearch(target)).toMatchObject({ entries: [], error: null, isPending: true });
  expect(state.searchRequests).not.toHaveBeenCalled();
  state.access = { accountKey: "account", canReadFiles: true, isPending: false, error: null };
  expect(useComposerPathSearch(target)).toMatchObject({
    entries: [{ path: "src/index.ts", kind: "file" }],
    error: null,
    isPending: false,
  });
});

it("shows the host's access error and sends no search when files cannot be read", () => {
  state.access = { accountKey: "account", canReadFiles: false, isPending: false, error: "Reconnect to this environment." };
  expect(useComposerPathSearch(target)).toMatchObject({ entries: [], error: "Reconnect to this environment." });
  expect(state.searchRequests).not.toHaveBeenCalled();
});

it("searches only the working directory for a bare @ in a session with no other folders", () => {
  useComposerPathSearch({ ...target, query: "" });
  expect(state.searchRequests).toHaveBeenCalledExactlyOnceWith({
    environmentId: target.environmentId,
    accountKey: "account",
    input: { cwd: "/repo", roots: ["/repo"], query: "", limit: 20 },
  });
});

it("searches the working directory first, then each other folder of the session once", () => {
  // The folder rule itself (granted folders, a draft's codebase roots) is in `composer-folders.test.ts`.
  state.otherFolders = ["/work/api", "/repo", "/work/api/"].join("\0");
  useComposerPathSearch({ ...target, threadId: "session-1" });
  expect(state.folderReads).toHaveBeenCalledWith({
    environmentId: target.environmentId,
    threadId: "session-1",
    isDraft: false,
  });
  expect(state.searchRequests).toHaveBeenCalledExactlyOnceWith({
    environmentId: target.environmentId,
    accountKey: "account",
    input: { cwd: "/repo", roots: ["/repo", "/work/api"], query: "src", limit: 20 },
  });
});

it("a draft asks for its codebase's folders", () => {
  useComposerPathSearch({ ...target, threadId: "draft-1", isDraft: true });
  expect(state.folderReads).toHaveBeenCalledWith({
    environmentId: target.environmentId,
    threadId: "draft-1",
    isDraft: true,
  });
});
