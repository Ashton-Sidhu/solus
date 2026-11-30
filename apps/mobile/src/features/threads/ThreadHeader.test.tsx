import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import type { AppBarProps } from "../../components/ui/AppBar.types";
import { overflowMenu, ThreadHeader } from "./ThreadHeader";

const openFiles = vi.fn();

function threadHeaderProps(): ComponentProps<typeof ThreadHeader> {
  return {
    title: "Session",
    subtitle: "",
    hasThreadCwd: true,
    inspectorMode: null,
    onOpenFilesInspector: openFiles,
    gitControls: {
      environmentId: "host",
      threadId: "session",
      canOpenFiles: true,
      currentBranch: "main",
      gitStatus: null,
      gitOperationLabel: null,
      onPull: async () => {},
      onRunAction: async () => null,
    },
  };
}
const terminalMenu = vi.hoisted(() => vi.fn(() => ({ title: "Terminal", icon: "terminal", items: [] })));
vi.mock("./ThreadGitControls", () => ({
  threadTerminalMenu: terminalMenu,
  useThreadGitMenuDefinition: () => ({ title: "Git controls", icon: "git", items: [] }),
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (s: string) => s,
  useMessages: () => (s: string) => s,
}));
vi.mock("../layout/workspace/useAndroidWorkspaceNavigation", () => ({
  useWorkspaceBackNavigation: () => vi.fn(),
}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({}),
  useWorkspacePaneState: () => ({ panes: { auxiliaryPaneVisible: false } }),
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: AppBarProps) => (
    <div>
      {props.actions?.map((action) => (
        <button key={action.accessibilityLabel} onClick={action.onPress}>
          {action.accessibilityLabel}
        </button>
      ))}
      {props.menus?.map((menu) => (
        <span key={menu.title}>
          {menu.title}
          {menu.items.map((item) => `[${item.title}]`).join("")}
        </span>
      ))}
    </div>
  ),
}));

it("opens files and shows Git for a checkout without terminal controls", () => {
  const props = threadHeaderProps();
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    for (const draft of [true, false]) {
      act(() => root.render(<ThreadHeader {...props} draft={draft} />));
      expect(container.textContent).toBe("Open filesGit controls");
      container.querySelector("button")!.click();

      act(() => root.render(
        <ThreadHeader {...props} draft={draft} gitControls={{ ...props.gitControls, canOpenFiles: false }} />,
      ));
      expect(container.textContent).toBe("Git controls");
    }
    expect(openFiles).toHaveBeenCalledTimes(2);
    expect(terminalMenu).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

it("keeps the bar short: Git and MCP share one More actions menu", () => {
  const mcpMenu = { title: "MCP servers", icon: "point.3.connected.trianglepath.dotted" as const, items: [] };
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() => root.render(<ThreadHeader {...threadHeaderProps()} mcpMenu={mcpMenu} />));
    expect(container.textContent).toBe("Open filesMore actions[Git controls][MCP servers]");
  } finally {
    act(() => root.unmount());
  }
});

it("puts each menu's status line at the top of its submenu", () => {
  const toggle = vi.fn();
  const menu = overflowMenu("More actions", [
    { title: "Git controls", icon: "terminal", items: [] },
    {
      title: "MCP servers",
      icon: "point.3.connected.trianglepath.dotted",
      status: "1 on in solus",
      items: [{ id: "mcp-a", title: "Linear", selected: true, onPress: toggle }],
    },
  ]);
  expect(menu.icon).toBe("ellipsis");
  const mcp = menu.items[1]!;
  expect("items" in mcp && mcp.items.map((item) => [item.title, "disabled" in item && item.disabled === true])).toEqual([
    ["1 on in solus", true],
    ["Linear", false],
  ]);
});
