import { RegistryContext } from "@effect/atom-react";
import type { PullRequestLabel } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  hostLabels: {
    "": [
      { name: "triage", color: "cccccc" },
      { name: "constructor", color: null },
      { name: "__proto__", color: null },
    ],
    release: [{ name: "release-blocker", color: "d73a4a" }],
  } as Record<string, readonly PullRequestLabel[]>,
  setQuery: (_query: string) => {},
  scope: "account-a",
  workspaceQuery: "",
  dispatch: vi.fn(),
  setControls: vi.fn(),
}));

vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => ({
    state: { tabs: { pullRequests: { searchMode: "searching", query: harness.workspaceQuery } } },
    dispatch: harness.dispatch,
  }),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {} }),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: readonly string[];
    renderItem: (info: { item: string; index: number }) => ReactNode;
  }) => props.data.map((item, index) => <div key={item}>{props.renderItem({ item, index })}</div>),
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../components/ui/SelectionRow", () => ({
  SelectionRow: (props: {
    title: string;
    leading?: ReactNode;
    selected: boolean;
    onPress: () => void;
  }) => (
    <button aria-label={props.title} aria-pressed={props.selected} onClick={props.onPress}>
      {props.leading}
    </button>
  ),
}));
vi.mock("./PullRequestLabelDot", () => ({
  PullRequestLabelDot: (props: { color: string | null }) => <span data-color={props.color === null ? "" : String(props.color)} />,
}));
vi.mock("./PullRequestSearchSheet", () => ({
  PullRequestSearchSheet: (props: {
    onQueryChange: (query: string) => void;
    children: (list: { paddingBottom: number }) => ReactNode;
  }) => {
    harness.setQuery = props.onQueryChange;
    return props.children({ paddingBottom: 0 });
  },
}));
vi.mock("./usePullRequestListControls", () => ({
  usePullRequestListControls: () => ({
    controlsFor: () => ({ filters: { labels: [["release-blocker"]] } }),
    setControls: harness.setControls,
  }),
}));
vi.mock("../../state/host-query-scope", () => ({
  useHostQueryTargets: (targets: readonly { environmentId: string }[]) =>
    targets.map((target) => ({ ...target, scope: harness.scope })),
}));
vi.mock("../../state/queries", () => ({ useDebouncedValue: (value: string) => value }));
vi.mock("../../state/pull-requests", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const answer = Atom.family((query: string) =>
    Atom.make(
      AsyncResult.success({
        labels: harness.hostLabels[query] ?? [],
        authors: [],
        references: [],
        truncated: false,
      }),
    ),
  );
  return {
    composerPullRequests: {
      filterOptions: (target: { input: { query?: string } }) => answer(target.input.query ?? ""),
    },
  };
});

import { PullRequestFilterSearchScreen } from "./PullRequestFilterSearchScreen";

it("replaces a typed author qualifier with the author picked from the sheet", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  harness.workspaceQuery = "author:alice fix";
  const registry = AtomRegistry.make();
  const container = document.createElement("div");
  const root = createRoot(container);
  const params = {
    kind: "authors" as const,
    environmentId: "env-1",
    environmentIds: [],
    suggestions: ["alice", "bob"],
    filterScope: JSON.stringify([undefined, []]),
  };
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <PullRequestFilterSearchScreen route={{ params }} />
      </RegistryContext.Provider>,
    ),
  );

  expect(container.querySelector('[aria-label="alice"]')?.ariaPressed).toBe("true");
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="bob"]')!.click());
  expect(harness.setControls).toHaveBeenCalledWith("env-1", {
    filters: { labels: [["release-blocker"]], author: "bob" },
  });
  expect(harness.dispatch).toHaveBeenCalledWith({
    type: "query",
    tab: "pullRequests",
    query: "fix",
  });

  act(() => root.unmount());
  registry.dispose();
  harness.workspaceQuery = "";
  vi.unstubAllGlobals();
});

it("keeps a selected host label's color after the search that found it is cleared", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const registry = AtomRegistry.make();
  const container = document.createElement("div");
  const root = createRoot(container);
  using _mounted = {
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
      vi.unstubAllGlobals();
    },
  };
  const dot = () =>
    container.querySelector('[aria-label="release-blocker"] span')?.getAttribute("data-color");
  const render = () => act(() => {
    root.render(
      <RegistryContext.Provider value={registry}>
        <PullRequestFilterSearchScreen
          route={{
            params: {
              kind: "labels",
              environmentId: "env-1",
              environmentIds: ["env-1"],
              suggestions: ["from-account-a"],
              labelColors: { "from-account-a": "#cccccc" },
              filterScope: JSON.stringify([undefined, [["env-1", "account-a"]]]),
            },
          }}
        />
      </RegistryContext.Provider>,
    );
  });

  render();
  expect(container.querySelector('[aria-label="from-account-a"]')).not.toBeNull();
  for (const label of ["constructor", "__proto__"]) {
    expect(container.querySelector(`[aria-label="${label}"] span`)?.getAttribute("data-color")).toBe("");
  }
  act(() => harness.setQuery("release"));
  expect(dot()).toBe("#d73a4a");
  act(() => harness.setQuery(""));
  expect(dot()).toBe("#d73a4a");

  harness.scope = "account-b";
  render();
  expect(dot()).toBe("");
  expect(container.querySelector('[aria-label="from-account-a"]')).toBeNull();
});
