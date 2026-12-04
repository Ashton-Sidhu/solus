import { expect, it, vi } from "vite-plus/test";
import { useOpenThread } from "./thread-inspector-navigation";

const stack = vi.hoisted(() => ({
  dispatch: vi.fn(),
  state: {
    routes: [
      { name: "Thread", params: { environmentId: "mac", threadId: "session-a" } },
      { name: "PullRequest" },
    ],
  },
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ dispatch: stack.dispatch, getState: () => stack.state }),
  StackActions: {
    popTo: (name: string, params: object, options: object) => ({ type: "popTo", name, params, options }),
    push: (name: string, params: object) => ({ type: "push", name, params }),
  },
}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({}));

it("returns to the source session but opens a different host or new draft normally", () => {
  const open = useOpenThread();
  open({ environmentId: "mac", threadId: "session-a" });
  expect(stack.dispatch).toHaveBeenLastCalledWith({
    type: "popTo", name: "Thread", params: { environmentId: "mac", threadId: "session-a" },
    options: { merge: true },
  });
  open({ environmentId: "linux", threadId: "session-a" });
  expect(stack.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: "push" }));
  open({ draft: { draftId: "new" } });
  expect(stack.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: "push" }));
});
