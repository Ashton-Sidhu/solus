import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type SessionKind = "ready" | "loading" | "unavailable";

const state = vi.hoisted(() => ({
  draft: true,
  hasServers: false,
  serverListeners: new Set<() => void>(),
  sessionKind: "ready" as SessionKind,
  navigate: vi.fn(),
  chooseProject: vi.fn(),
  chooseHost: vi.fn(),
  viewportHeight: 640,
  layout: "expanded",
  worktreeBase: null as string | null,
  hasGitRepository: true,
  hasRepositoryChoices: true,
  blurDraft: vi.fn(),
  chooseCodebase: vi.fn(),
  dismissKeyboard: vi.fn(),
}));
vi.mock("@react-navigation/native", () => ({
  useRoute: () => ({ key: "thread-route" }),
  useIsFocused: () => true,
  useNavigation: () => ({ navigate: state.navigate, dispatch: vi.fn() }),
  CommonActions: { setParams: (params: { inspector?: string }) => ({ type: "SET_PARAMS", payload: params }) },
  StackActions: {},
}));
vi.mock("react-native", () => ({ View: ({ children }: { children: ReactNode }) => children }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: state.dismissKeyboard },
}));
vi.mock("../../components/ComposerToolbar", () => ({
  ComposerInlineControl: ({ label, disabled, onPress }: {
    label: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => <button disabled={disabled} onClick={onPress}>{label}</button>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ actions, onPressAction }: {
    actions: { id: string; title: string }[];
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) => actions.map(({ id, title }) => (
    <button key={id} onClick={() => onPressAction({ nativeEvent: { event: id } })}>{title}</button>
  )),
}));
vi.mock("../../state/use-composer-drafts", () => ({ retargetNewTaskDraft: vi.fn() }));
vi.mock("@solus-mobile/app/app-context", () => ({
  AppProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../running-servers/running-servers-store", () => {
  const store = {
    subscribe: (changed: () => void) => {
      state.serverListeners.add(changed);
      return () => state.serverListeners.delete(changed);
    },
    retainCheckouts: () => () => {},
    status: "ready",
    rowsForScope: () => ({ sessionRows: state.hasServers ? [{}] : [], otherRows: [{}] }),
  };
  return { runningServersFor: () => store };
});
vi.mock("../sharing/useDraftShareImport", () => ({
  useDraftShareImport: () => ({ flowKey: undefined, importingShare: false }),
}));
vi.mock("../../solus/runtime", () => ({ solus: {} }));
vi.mock("../../solus/use-thread-session", () => ({
  useThreadSession: () =>
    state.sessionKind === "ready"
      ? {
          kind: "ready",
          hostId: "host",
          id: "session",
          store: { controller: {
            hostId: "host",
            run: { sessionId: "session" },
            chooseWorktreeBase: (base: string | null) => { state.worktreeBase = base; },
            chooseCodebase: state.chooseCodebase,
          } },
        }
      : { kind: state.sessionKind, hostId: "host" },
}));
vi.mock("../layout/workspace/useAndroidWorkspaceNavigation", () => ({
  useAndroidWorkspaceBack: () => () => {},
  useWorkspaceBackNavigation: () => () => {},
}));
vi.mock("../../solus/use-thread-screen-data", () => ({
  useThreadScreenData: () => ({
    binding: { environmentId: "host" },
    draft: state.draft
      ? {
          title: "project",
          editorRef: { current: { blur: state.blurDraft } },
          chooseProject: state.chooseProject,
          chooseEnvironment: state.chooseHost,
        }
      : null,
    header: { title: "Thread", projectName: "project", cwd: "/repo/worktree", draft: state.draft },
  }),
}));
vi.mock("../../solus/use-draft-start", () => ({
  useDraftStart: () => ({
    meta: {
      run: {
        projectDirectory: "/repo",
        worktreeBaseBranch: state.worktreeBase,
        checkoutWorktree: null,
      },
      runOptions: { canChooseStart: true },
    },
    codebase: {
      options: ["shop", "api", "web", "platform"].map((name) => ({ id: name, name })),
      codebaseId: "shop",
      needsChoice: false,
    },
    choices: {
      choices: state.hasRepositoryChoices ? [{ repositoryPath: "/api" }] : [],
      tracksGitRepositories: state.hasRepositoryChoices,
    },
    selection: { label: "1 repository", needsChoice: false },
  }),
}));
vi.mock("../../solus/use-mcp-project-menu", () => ({ useMcpProjectMenu: () => null }));
vi.mock("./useContinueOnHostAction", () => ({ useContinueOnHostAction: () => null }));
vi.mock("../../solus/CheckoutGit", () => ({
  useCheckoutGitControls: () => ({ environmentId: "host", threadId: "session" }),
  useFolderBranch: () => ({ data: { isRepo: state.hasGitRepository } }),
}));
vi.mock("../../solus/checkout-git", () => ({
  checkoutBranch: () => state.hasGitRepository ? { kind: "branch", name: "main" } : { kind: "no-repository" },
}));
vi.mock("./ThreadHeader", () => ({
  ThreadHeader: ({ onOpenFilesInspector, onOpenRunningServers }: { onOpenFilesInspector: () => void; onOpenRunningServers?: () => void }) => (
    <>
      <button onClick={onOpenFilesInspector}>Files</button>
      {onOpenRunningServers ? <button onClick={onOpenRunningServers}>Running servers</button> : null}
    </>
  ),
  ThreadNavigationHeader: () => null,
}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { variant: state.layout }, showInspector: vi.fn() }),
  Inspector: ({ content }: { content: { active: string; panes: { key: string; render: () => ReactNode }[] } }) =>
    content.panes.find(pane => pane.key === content.active)?.render(),
}));
vi.mock("../../solus/session-feed", async () => {
  const { createContext } = await import("react");
  return { SessionCardRenderer: createContext(null) };
});
vi.mock("../../solus/ConversationCard", () => ({ ConversationCard: () => null }));
vi.mock("@solus-mobile/features/threads/ThreadMcpApp", () => ({ ThreadMcpApp: () => null }));
vi.mock("../layout/workspace-inspector-sheet", async () => {
  const { createContext } = await import("react");
  return { InspectorSheetContext: createContext(null) };
});
vi.mock("../files/thread-file-navigator-pane", () => ({
  ThreadFileNavigatorPane: ({ onSelectFile }: { onSelectFile: (path: string) => void }) =>
    <button onClick={() => onSelectFile("src/file.ts")}>src/file.ts</button>,
}));
vi.mock("./git/GitOverviewSheet", () => ({ GitOverviewSheet: () => null }));
vi.mock("./ThreadDetailScreen", () => ({
  ThreadDetailScreen: ({
    draftMode,
    layoutVariant,
  }: {
    draftMode?: { controls: (height: number) => ReactNode };
    layoutVariant: string;
  }) => (
    <>
      <input data-state={draftMode ? "draft" : "live"} data-layout={layoutVariant} />
      {draftMode?.controls(state.viewportHeight)}
    </>
  ),
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./thread-inspector-preview", () => ({
  InspectorContentScope: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./thread-inspector-header", () => ({
  ThreadInspectorHeader: ({ onClose }: { onClose: () => void }) => (
    <button onClick={onClose}>Close thread</button>
  ),
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: () => <button>Back to list</button>,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: ({ title }: { title: string }) => <span>{title}</span>,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: ({ size }: { size: string }) => (
    <span role="progressbar" data-size={size} />
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./NewTaskHero", () => ({
  draftHeroContent: () => () => null,
  SHORT_DRAFT_VIEWPORT_HEIGHT: 380,
}));
vi.mock("./DraftEnvironmentControl", () => ({
  DraftEnvironmentControl: () => null,
  DraftContextControls: ({ onChooseProject, onChooseEnvironment }: {
    onChooseProject: () => void;
    onChooseEnvironment: () => void;
  }) => (
    <>
      <button onClick={onChooseProject}>Change project</button>
      <button onClick={onChooseEnvironment}>Change host</button>
    </>
  ),
}));

import { ThreadRouteScreen } from "./ThreadRouteScreen";

it.each(["compact", "expanded"])("opens the host repository picker from a %s draft", (layout) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  state.layout = layout;
  const render = () => act(() => root.render(
    <ThreadRouteScreen route={{ params: { draft: { environmentId: "host", projectId: "/repo" } } }} />,
  ));
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((button) => button.textContent === label);
  try {
    render();
    expect(button("1 repository")).toBeUndefined();
    act(() => button("Current checkout")!.click());
    render();
    expect(button("New worktree")).toBeDefined();
    act(() => button("1 repository")!.click());
    expect(state.blurDraft).toHaveBeenCalled();
    expect(state.dismissKeyboard).toHaveBeenCalledWith({ animated: true });
    expect(state.navigate).toHaveBeenLastCalledWith("NewTaskRepositories", {
      environmentId: "host",
      threadId: "session",
    });
    act(() => button("platform")!.click());
    expect(state.chooseCodebase).toHaveBeenLastCalledWith("platform");
    act(() => button("No codebase")!.click());
    expect(state.chooseCodebase).toHaveBeenLastCalledWith(null);
    // A plain folder can lose all worktree candidates when its codebase changes.
    state.hasGitRepository = false;
    state.hasRepositoryChoices = false;
    render();
    act(() => button("New worktree")!.click());
    expect(state.worktreeBase).toBeNull();
  } finally {
    act(() => root.unmount());
    state.layout = "expanded";
    state.worktreeBase = null;
    state.hasGitRepository = true;
    state.hasRepositoryChoices = true;
  }
});

it("keeps project and host selection in reach when the draft viewport is short", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  state.draft = true;
  state.viewportHeight = 320;
  try {
    act(() => root.render(
      <ThreadRouteScreen route={{ params: { draft: { environmentId: "host", projectId: "/repo" } } }} />,
    ));
    const buttons = [...container.querySelectorAll("button")];
    act(() => buttons.find(button => button.textContent === "Change project")!.click());
    act(() => buttons.find(button => button.textContent === "Change host")!.click());
    expect(state.chooseProject).toHaveBeenCalledTimes(1);
    expect(state.chooseHost).toHaveBeenCalledTimes(1);
  } finally {
    state.viewportHeight = 640;
    act(() => root.unmount());
  }
});

it("keeps the same editor when the draft becomes a thread and opens its files on the same host", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () =>
    act(() =>
      root.render(
        <ThreadRouteScreen
          route={{
            params: state.draft
              ? { draft: { environmentId: "host", projectId: "/repo" } }
              : { environmentId: "host", threadId: "session" },
          }}
        />,
      ),
    );
  try {
    render();
    const input = container.querySelector("input");
    expect(input?.dataset.state).toBe("draft");
    expect(input?.dataset.layout).toBe("expanded");
    const click = (label: string) => act(() => [...container.querySelectorAll("button")].find(button => button.textContent === label)!.click());
    click("Files");
    click("src/file.ts");
    expect(state.navigate).toHaveBeenLastCalledWith("NewTaskFile", {
      threadId: "session",
      path: ["src", "file.ts"],
      environmentId: "host",
      cwd: "/repo/worktree",
      projectName: "project",
    });

    state.draft = false;
    render();
    expect(container.querySelector("input")).toBe(input);
    expect(input?.dataset.state).toBe("live");
    click("Files");
    click("src/file.ts");
    expect(state.navigate).toHaveBeenLastCalledWith("ThreadFile", {
      path: ["src", "file.ts"],
      environmentId: "host",
      threadId: "session",
      cwd: "/repo/worktree",
      projectName: "project",
    });
    expect(container.textContent).not.toContain("Running servers");
    act(() => {
      state.hasServers = true;
      state.serverListeners.forEach((changed) => changed());
    });
    const servers = [...container.querySelectorAll("button")].find((button) => button.textContent === "Running servers");
    act(() => servers!.click());
    expect(state.navigate).toHaveBeenLastCalledWith("ThreadRunningServers", {
      environmentId: "host",
      threadId: "session",
    });
    act(() => {
      state.hasServers = false;
      state.serverListeners.forEach((changed) => changed());
    });
    expect(container.textContent).not.toContain("Running servers");
  } finally {
    act(() => root.unmount());
    state.draft = true;
    state.hasServers = false;
  }
});

it("keeps the inspector close control while a thread loads or is unavailable", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const onClose = vi.fn();
  const render = (sessionKind: SessionKind) => {
    state.sessionKind = sessionKind;
    act(() =>
      root.render(
        <ThreadRouteScreen
          route={{ params: { environmentId: "host", threadId: "session" } }}
          inspectorPresentation={{ onClose }}
        />,
      ),
    );
  };
  try {
    render("loading");
    expect(container.textContent).toContain("Opening thread");
    expect(container.querySelector('[role="progressbar"]')?.getAttribute("data-size")).toBe("small");
    expect(container.querySelector("button")?.textContent).toBe("Close thread");
    render("unavailable");
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(container.textContent).toContain("Thread unavailable");
    expect([...container.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Close thread",
    ]);
    act(() => container.querySelector("button")!.click());
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    state.sessionKind = "ready";
  }
});
