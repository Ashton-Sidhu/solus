import { afterEach, expect, it, vi } from "vite-plus/test";
import type { SessionContinuation } from "@solus/contracts/session-continuation";
import type { WatchSessionResult } from "@solus/contracts/types";
import type { ConversationTarget } from "@solus-mobile/features/conversation/conversation-controller";
import { SolusApp } from "@solus-mobile/app/solus-app";
import { memoryKeyValueStore, memorySecretStore } from "@solus-mobile/platform/ports";
import { WsTransport } from "@solus/client-core/ws-transport";

const RECORD: NonNullable<ConversationTarget["record"]> = {
  sessionId: "s1", provider: "replay", projectPath: "/p", cwd: "/p", model: null, reasoningEffort: null, title: "Fix", customTitle: null,
};
const pending: SessionContinuation = { state: "pending", targetHostId: "win-install", targetLabel: "Windows box", acceptedAt: 1 };

let dispose = () => {};
afterEach(() => {
  dispose();
  vi.restoreAllMocks();
});

async function openOn(watched: WatchSessionResult) {
  let next = 0;
  const app = new SolusApp({
    storage: memoryKeyValueStore(),
    secrets: memorySecretStore(),
    fetch: () => new Promise<Response>(() => {}),
    createTransport: (o) => new WsTransport(o),
    openBrowser: async () => {},
    deviceLabel: "Test",
    uuid: () => "fixture-" + ++next,
  });
  dispose = () => app.dispose();
  await app.registry.load();
  await app.registry.savePaired({ id: "mac", url: "http://mac.invalid", label: "Mac" }, "fixture");
  await app.registry.savePaired({ id: "win-install", url: "http://win.invalid", label: "Windows box" }, "fixture");
  const connection = app.connections.connection("mac")!;
  vi.spyOn(connection.api, "modelProfilesStatus").mockRejectedValue(new Error("offline"));
  vi.spyOn(connection.api, "loadSessionPage").mockResolvedValue({ messages: [], before: null });
  vi.spyOn(connection.api, "describeSession").mockRejectedValue(new Error("offline"));
  vi.spyOn(connection.api, "watchSession").mockResolvedValue(watched);
  const store = app.conversation("mac", { record: RECORD })!;
  await vi.waitFor(() => expect(store.controller.phase.kind).toBe("ready"));
  const event = (continuation: SessionContinuation | null) =>
    connection.events.receive({
      type: "session.eventReceived",
      occurredAt: Date.now(),
      payload: { sessionId: "s1", event: { type: "session_continuation", continuation } },
    });
  return { app, store, connection, event };
}

// The watch reply is the state on open; each change after it comes as `session_continuation` (running-turn-open rule 5).
it("reads the continuation from the watch reply and follows each change the host sends", async () => {
  const { store, event } = await openOn({ continuation: pending });
  expect(store.metaSnapshotOf().continuation).toEqual(pending);
  const told = vi.fn();
  store.meta.subscribe(told);
  event({ state: "continuing", targetHostId: "win-install", targetLabel: "Windows box", step: "transfer" });
  expect(store.metaSnapshotOf().continuation).toMatchObject({ state: "continuing", step: "transfer" });
  expect(told).toHaveBeenCalled();
  event(null);
  expect(store.metaSnapshotOf().continuation).toBeNull();
});

it("shows no continuation when the watch reply has none", async () => {
  const { store } = await openOn({});
  expect(store.metaSnapshotOf().continuation).toBeNull();
});

it("asks the session's host to continue, keep it here, and dismiss, and shows each answer", async () => {
  const { store, connection } = await openOn({});
  const start = vi.spyOn(connection.api, "sessionContinue").mockResolvedValue(pending);
  const cancel = vi.spyOn(connection.api, "sessionContinueCancel").mockResolvedValue();
  const dismiss = vi.spyOn(connection.api, "sessionContinuationDismiss").mockResolvedValue();
  await store.controller.continueOnHost("win-install");
  expect(start).toHaveBeenCalledWith({ sessionId: "s1", targetHostId: "win-install" });
  expect(store.metaSnapshotOf().continuation).toEqual(pending);
  await store.controller.keepHere();
  expect(cancel).toHaveBeenCalledWith({ sessionId: "s1" });
  expect(store.metaSnapshotOf().continuation).toBeNull();
  // A failed continuation stays until the person dismisses it.
  vi.spyOn(connection.api, "sessionContinue").mockResolvedValue({
    state: "failed", targetHostId: "win-install", targetLabel: "Windows box", reason: "target-unreachable", message: "No route",
  });
  await store.controller.continueOnHost("win-install");
  await store.controller.dismissContinuation();
  expect(dismiss).toHaveBeenCalledWith({ sessionId: "s1" });
  expect(store.metaSnapshotOf().continuation).toBeNull();
});

// On `continued` the session runs its next turn on the target: the conversation, and its draft, go there once.
it("follows a continued session to the target host once, by the installation id the host names", async () => {
  const { app, store, event } = await openOn({});
  app.saveDraft("mac", "s1", "next step");
  expect(app.followContinuation(store)).toBeNull();
  event({ state: "continued", targetHostId: "win-install", targetLabel: "Windows box", at: 5 });
  const moved = app.followContinuation(store);
  expect(moved?.controller.hostId).toBe("win-install");
  expect(moved?.controller.run.sessionId).toBe("s1");
  expect(app.openConversation("mac", "s1")).toBeNull();
  expect(app.openConversation("win-install", "s1")).toBe(moved);
  expect(app.draft("win-install", "s1")).toBe("next step");
  expect(app.draft("mac", "s1")).toBe("");
  // The source's row stays until dismissed: a second read of it does not move the session again.
  expect(app.followContinuation(store)).toBeNull();
});

it("stays when this phone does not know the target host", async () => {
  const { app, store, event } = await openOn({});
  event({ state: "continued", targetHostId: "unknown", targetLabel: "Lab box", at: 5 });
  expect(app.followContinuation(store)).toBeNull();
  expect(app.openConversation("mac", "s1")).toBe(store);
});

// The agent's card answered here or on another client stays where it was, as one line; other own cards leave.
it("keeps an answered continue-host card in the conversation with its answer", async () => {
  const { store, connection } = await openOn({});
  const send = (event: Parameters<typeof store.controller.model.apply>[0]) =>
    connection.events.receive({ type: "session.eventReceived", occurredAt: Date.now(), payload: { sessionId: "s1", event } });
  send({ type: "question_request", questionId: "move", questions: [], kind: "continue-host", continueHost: { chosenHostId: "win-install", targets: [] } });
  send({ type: "question_request", questionId: "add", questions: [], kind: "host-link", hostLink: { reason: "x" } });
  const answered = (questionId: string) => ({ type: "question_answered" as const, timestamp: 2, answer: { questionId, questions: [], answers: { status: "chosen", hostId: "win-install" } } });
  send(answered("move"));
  send(answered("add"));
  expect(store.metaSnapshotOf().questions).toEqual([]);
  expect(store.item("host-question:move")).toMatchObject({ kind: "host_question", answers: { status: "chosen", hostId: "win-install" } });
  expect(store.item("host-question:add")).toBeUndefined();
  // The host's list of open requests does not remove it either.
  send({ type: "pending_input_sync", pendingInputEvents: [] });
  expect(store.item("host-question:move")).toBeDefined();
});

it("retries a turn only when its sync setup step failed", async () => {
  const { store, connection } = await openOn({});
  const retry = vi.spyOn(connection.api, "retry").mockResolvedValue();
  const card = (recovery: "sync" | "worktree") => ({
    type: "status_card" as const,
    card: { id: `turn-${recovery}`, title: "Setup stopped", icon: "server" as const, status: "error" as const, recovery, steps: [{ id: "sync", label: "Syncing session", status: "error" as const }] },
  });
  store.controller.model.apply(card("worktree"));
  await store.controller.retrySessionSync("setup:turn-worktree");
  expect(retry).not.toHaveBeenCalled();
  store.controller.model.apply(card("sync"));
  await store.controller.retrySessionSync("setup:turn-sync");
  expect(retry).toHaveBeenCalledWith(expect.anything(), { prompt: "" });
});
