import { Alert } from "react-native";
import { orderedSessionSection } from "@solus-mobile/features/sessions/session-list-layout";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { undoListChange } from "@solus-mobile/features/sessions/session-undo";
import { scopedThreadKey } from "../../lib/scopedEntities";
import * as Dialog from "../../components/ui/Dialog";
import { hostReadScope } from "./session-screen-answers";
import {
  createSessionMovePlanner,
  sessionDropLifecycle,
  type SessionMoveDestination,
} from "./threadOrder";
import { queuedRowKeys, sessionListDeps } from "./session-list-deps";
import { hostRows } from "../layout/workspace/host-stores";
import { queuedEditDraftKey } from "./queued-edit";
import { abortComposerDraftOperationsWhere } from "./composer-drafts";
import { sessionOrder } from "./session-order";
import { solus } from "../../runtime";

type RowRef = Pick<SessionRow, "hostId" | "sessionId">;

const scopedKeyOf = (row: RowRef) => scopedThreadKey(row.hostId, row.sessionId);

export function canControlSessionList(hostId: string): boolean {
  return hostRows.row(hostId)?.hasListControls === true;
}

async function change(row: RowRef, operation: () => Promise<unknown>, scope: "all" | "sessions" = "sessions") {
  try {
    solus.sessionList.noteRowAction(row.hostId);
    await operation();
    if (scope === "all") solus.threads.load(row.hostId);
    return true;
  } catch (error) {
    Alert.alert(
      "Could not update the session",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}

async function pin(row: RowRef, wanted: boolean) {
  const session = solus.threads.thread(row.hostId, row.sessionId);
  if (!session) return false;
  if (!!solus.threadList.facts().pins?.has(session.key) === wanted) return true;
  return change(row, () => solus.threadList.togglePin(session));
}

async function updateList(row: SessionRow, run: () => Promise<boolean>, action?: "snooze" | "unpin") {
  const claim = solus.sessionUndo.begin(row.key);
  const succeeded = await run();
  if (!action || !succeeded || !claim.isCurrent()) {
    claim.finish();
    return succeeded;
  }
  const { snoozedUntil } = row.placement;
  solus.sessionUndo.show({
    action: action === "snooze" ? "Snoozed" : "Unpinned",
    claim,
    undo: () =>
      undoListChange(action, snoozedUntil, {
        pin: () => pin(row, true),
        snooze: (until) => change(row, () => solus.threadList.snooze(row.hostId, row.sessionId, until)),
      }),
  });
  return true;
}

function hostFor(row: RowRef) {
  const host = solus.connections.connection(row.hostId);
  if (host?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  return host.api;
}

const generatingTitles = new Set<string>();

async function move(row: SessionRow, destination: SessionMoveDestination): Promise<boolean> {
  if (solus.sessionList.isHolding() || sessionOrder.isDropBusy()) return false;
  const current = solus.sessionList.row(row.key);
  if (!current || current.placement.archivedAt !== null || !canControlSessionList(row.hostId)) return false;
  const { placement } = current;
  const section =
    (typeof destination === "object" && destination.section) ||
    (placement.pinnedAt !== null ? "pinned" : "active");
  if (section === "settled") {
    if (placement.pinnedAt === null) return listActions.settle(current);
    if (placement.settledAt !== null) return listActions.unpin(current);
    if (!(await listActions.settle(current))) return false;
    return pin(current, false);
  }
  const now = Date.now();
  const placements = solus.sessionList.placements();
  const ordered = orderedSessionSection(
    placements,
    section,
    { pendingOrder: null, queuedKeys: queuedRowKeys(new Set()) },
    sessionListDeps,
    now,
  );
  const reorderableHostIds = new Set(
    hostRows.rows().filter((host) => host.hasListControls).map((host) => host.hostId),
  );
  const assignments = createSessionMovePlanner({
    ordered,
    all: placements,
    section,
    reorderableHostIds,
  })(row.key, destination);
  if (!assignments) return false;
  const byKey = new Map(placements.map((item) => [item.key, item]));
  const scopes = new Map([...reorderableHostIds].map((hostId) => [hostId, hostReadScope(hostId)]));
  const check = (hostId: string) => {
    if (hostReadScope(hostId) !== scopes.get(hostId)) throw new Error("The connection changed.");
  };
  sessionOrder.setDropBusy(true);
  try {
    return await change(current, async () => {
      if (!ordered.some((item) => item.key === current.key)) {
        const lifecycle = sessionDropLifecycle(placement, section, now);
        if (lifecycle.unsnooze || (section === "pinned" && placement.snoozedUntil !== null))
          await solus.threadList.snooze(current.hostId, current.sessionId, null);
        check(current.hostId);
        if (lifecycle.unsettle) await solus.threadList.setSettled(current.hostId, current.sessionId, false);
        check(current.hostId);
        if (lifecycle.pin || lifecycle.unpin) {
          if (!(await pin(current, lifecycle.pin))) throw new Error("Could not move the session.");
        }
      }
      await Promise.all(assignments.map(async (assignment) => {
        const target = byKey.get(assignment.id);
        if (!target) return;
        check(target.hostId);
        await solus.threadList.setListControls(
          target.hostId,
          target.sessionId,
          section === "active" ? { activeOrderKey: assignment.orderKey } : { pinOrderKey: assignment.orderKey },
        );
      }));
    });
  } finally {
    sessionOrder.setDropBusy(false);
  }
}

export const listActions = {
  acknowledgeSelection(row: RowRef, kind: "select" | "expand" = "select") {
    void solus.threadList.reportReadAction(row.hostId, row.sessionId, { kind }).catch(() =>
      Alert.alert("Could not update read status"));
  },
  async toggleRead(row: SessionRow) {
    const turnId = row.view?.readState?.turnId;
    if (!turnId || solus.sessionList.row(row.key)?.view?.readState?.turnId !== turnId) return;
    try {
      await solus.threadList.reportReadAction(row.hostId, row.sessionId, { kind: "toggle", turnId });
    } catch (error) {
      Alert.alert(
        "Could not update read status",
        error instanceof Error ? error.message : String(error),
      );
    }
  },
  archive: (row: SessionRow) =>
    updateList(row, () =>
      change(row, async () => {
        await solus.threadList.setArchived(row.hostId, row.sessionId, true);
        const key = scopedKeyOf(row);
        abortComposerDraftOperationsWhere(
          (draftKey) => draftKey === key || draftKey.startsWith(queuedEditDraftKey(key, "")),
        );
      }),
    ),
  settle(row: SessionRow) {
    const scope = hostReadScope(row.hostId);
    const checkScope = () => {
      if (hostReadScope(row.hostId) !== scope) throw new Error("The connection changed.");
    };
    return updateList(row, () =>
      change(row, () => solus.threadList.completeTree(row.hostId, row.sessionId, checkScope)),
    );
  },
  unsettle: (row: SessionRow) =>
    updateList(row, () => change(row, () => solus.threadList.setSettled(row.hostId, row.sessionId, false))),
  snooze: (row: SessionRow, untilMs: number) =>
    updateList(row, () => change(row, () => solus.threadList.snooze(row.hostId, row.sessionId, untilMs)), "snooze"),
  unsnooze: (row: SessionRow) =>
    updateList(row, () => change(row, () => solus.threadList.snooze(row.hostId, row.sessionId, null))),
  pin: (row: SessionRow) => updateList(row, () => pin(row, true)),
  unpin: (row: SessionRow) => updateList(row, () => pin(row, false), "unpin"),
  setAutoSettle: (row: SessionRow, enabled: boolean) =>
    change(row, () => solus.threadList.setListControls(row.hostId, row.sessionId, { autoSettle: enabled })),
  move,
  async regenerateTitle(row: SessionRow) {
    const scope = hostReadScope(row.hostId);
    const key = JSON.stringify([scope, row.hostId, row.sessionId]);
    if (generatingTitles.has(key)) return false;
    generatingTitles.add(key);
    try {
      return await change(row, async () => {
        const api = hostFor(row);
        const info = await api.getSessionInfo(row.sessionId);
        const prompt = info?.firstMessage?.trim();
        if (!prompt) throw new Error("Could not find the opening prompt.");
        if (hostReadScope(row.hostId) !== scope) throw new Error("The connection changed.");
        const result = await api.generateSessionMetadata(prompt, info?.cwd || row.placement.folderPath, {
          sessionId: row.sessionId,
        });
        if (!result?.title) throw new Error("Could not generate a session title.");
        if (hostReadScope(row.hostId) !== scope) throw new Error("The connection changed.");
        await api.setSessionTitle(row.sessionId, result.title, "generated", result.description);
        if (row.placement.pinnedAt !== null) await solus.threadList.loadPins(row.hostId);
      });
    } finally {
      generatingTitles.delete(key);
    }
  },
  rename: (row: SessionRow) =>
    Dialog.prompt({
      title: "Rename session",
      initialValue: row.title,
      confirmText: "Save",
      onConfirm: (title) =>
        void change(row, () => solus.threadList.rename(row.hostId, row.sessionId, title.trim() || null)),
    }),
};
