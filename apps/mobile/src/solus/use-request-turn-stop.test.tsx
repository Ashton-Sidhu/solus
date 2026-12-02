import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ConfirmDialogRequest } from "../components/ui/Dialog.types";
import { useRequestTurnStop } from "./use-request-turn-stop";

const harness = vi.hoisted(() => ({
  scope: "account-a:connection-a",
  onPage: true,
  confirm: vi.fn<(request: ConfirmDialogRequest) => void>(),
}));
vi.mock("../state/host-query-scope", () => ({ hostQueryScope: () => harness.scope }));
vi.mock("../features/threads/threadForkNavigation", () => ({
  watchShownPage: () => () => harness.onPage,
}));
vi.mock("../components/ui/Dialog", () => ({ confirm: harness.confirm }));

function mount() {
  const root = createRoot(document.createElement("div"));
  const controller = {
    hostId: "host",
    mayDrive: true,
    run: { sessionId: "session", title: "Work" },
    stopTarget: vi.fn<() => Promise<string | null>>().mockResolvedValue("turn-1"),
    stop: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  };
  let press = () => {};
  function StopButton() {
    press = useRequestTurnStop(controller, true);
    return null;
  }
  act(() => root.render(<StopButton />));
  return {
    controller,
    press: () => act(async () => press()),
    [Symbol.dispose]() { act(() => root.unmount()); },
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  harness.scope = "account-a:connection-a";
  harness.onPage = true;
  harness.confirm.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("the mobile Stop confirmation", () => {
  it("confirms once for the same target and asks again for a new turn", async () => {
    using screen = mount();
    await screen.press();
    harness.confirm.mock.lastCall?.[0].onConfirm();
    expect(screen.controller.stop).toHaveBeenCalledWith("turn-1");
    await screen.press();
    expect(harness.confirm).toHaveBeenCalledTimes(1);
    expect(screen.controller.stop).toHaveBeenCalledTimes(2);

    screen.controller.stopTarget.mockResolvedValue("turn-2");
    await screen.press();
    expect(harness.confirm).toHaveBeenCalledTimes(2);
    expect(screen.controller.stop).toHaveBeenCalledTimes(2);
  });

  it("drops a confirmation after the account or connection changes", async () => {
    using screen = mount();
    await screen.press();
    const confirm = harness.confirm.mock.lastCall?.[0].onConfirm;
    expect(confirm).toBeDefined();
    harness.scope = "account-b:connection-b";
    confirm?.();
    expect(screen.controller.stop).not.toHaveBeenCalled();
  });
});
