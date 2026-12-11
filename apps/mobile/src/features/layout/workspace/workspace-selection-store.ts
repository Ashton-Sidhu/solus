import type { NavigationState } from "@react-navigation/native";
import * as Linking from "expo-linking";
import { AppState, Dimensions, Platform } from "react-native";

import { deriveLayout } from "../../../lib/layout";
import {
  NATIVE_METRICS_TIMEOUT_MS,
  nativeWorkspaceColumnsSupportedFor,
} from "../../../native/NativeWorkspaceColumns";
import {
  currentNativeLayoutMetrics,
  firstNativeLayoutMetrics,
} from "../../../native/native-layout-metrics";
import {
  workspaceSelectionsPreference,
  type WorkspaceSelections,
} from "@solus-mobile/features/preferences/device-preference-fields";
import { rootStackState, type RootStackNavigation } from "../../../lib/root-stack-reset";
import { workspaceRoutesOf } from "../workspace-overlay-routes";
import { solus } from "../../../runtime";
import {
  rememberedSettingsPage,
  workspaceSelectionsIn,
  type WorkspaceSelectionCheck,
} from "./workspace-tab-navigation";

const REMEMBERS = Platform.OS === "ios";
const OPENING_SESSION_HOLD_MS = 3_000;


let selections: WorkspaceSelections = {};
let saved = selections;
let hydrated = false;
let appStateListening = false;

function ensureSaveOnBackground() {
  if (appStateListening) return;
  appStateListening = true;
  AppState.addEventListener("change", (status) => {
    if (status !== "active") save();
  });
}

function save() {
  const writing = selections;
  if (saved === writing) return;
  solus.devicePreferences.set(workspaceSelectionsPreference, writing);
  solus.devicePreferences.flush();
  saved = writing;
}


function withoutRouteKeys(saved: WorkspaceSelections | undefined): WorkspaceSelections {
  const omitKey = <Selection extends { readonly key?: string }>({ key: _, ...rest }: Selection) =>
    rest;
  const {
    threads,
    pullRequests,
    issues,
    settingsKey: _,
    threadsDraft: _draft,
    ...rest
  } = saved ?? {};
  return {
    ...rest,
    ...(threads ? { threads: omitKey(threads) } : {}),
    ...(pullRequests ? { pullRequests: omitKey(pullRequests) } : {}),
    ...(issues ? { issues: omitKey(issues) } : {}),
  };
}

export function hydrateWorkspaceSelections() {
  if (!REMEMBERS || hydrated) return;
  hydrated = true;
  selections = {
    ...withoutRouteKeys(solus.devicePreferences.get(workspaceSelectionsPreference)),
    ...selections,
  };
  saved = selections;
  ensureSaveOnBackground();
}

export function currentWorkspaceSelections() {
  return selections;
}

export function recordWorkspaceSelections(state: NavigationState | undefined) {
  if (!REMEMBERS || !state) return;
  selections = workspaceSelectionsIn(state.routes.slice(0, state.index + 1), selections);
}

function hostRemoved(hostId: string) {
  return (
    solus.registry.listState() === "ready" &&
    solus.registry.directoryState() === "ready" &&
    solus.registry.host(hostId) === undefined
  );
}

export const workspaceSelectionCheck: WorkspaceSelectionCheck = {
  thread: (selection) => {
    if (hostRemoved(selection.environmentId)) return false;
    if (solus.threads.thread(selection.environmentId, selection.threadId)) return true;
    return solus.threads.stateOf(selection.environmentId).kind !== "loaded";
  },
  pullRequest: (selection) => !hostRemoved(selection.environmentId),
  issue: (selection) => !hostRemoved(selection.environmentId),
};

export function workspaceHasColumns() {
  const metrics = currentNativeLayoutMetrics();
  const { width, height } = metrics ?? Dimensions.get("window");
  return deriveLayout({
    width,
    height,
    nativeMetrics: metrics,
    nativeWorkspace: nativeWorkspaceColumnsSupportedFor(metrics),
  }).usesSplitView;
}

export function settingsLinkPage() {
  return REMEMBERS && workspaceHasColumns() ? rememberedSettingsPage(selections) : undefined;
}

export function holdSessionOpening(hostId: string, sessionId: string): void {
  let stopReading: (() => void) | null = null;
  const open = () => {
    if (stopReading !== null) return;
    const thread = solus.threads.thread(hostId, sessionId);
    const store =
      solus.openConversation(hostId, sessionId) ??
      (thread ? solus.conversation(hostId, { record: thread.record }) : null);
    if (store) stopReading = solus.observeConversation(store);
  };
  const stopThreads = solus.threads.changes.subscribe(open);
  const stopConnections = solus.connections.changes.subscribe(open);
  open();
  setTimeout(() => {
    stopThreads();
    stopConnections();
    stopReading?.();
  }, OPENING_SESSION_HOLD_MS);
}

export async function launchWorkspaceURL(): Promise<string | null> {
  if (Platform.OS !== "ios" || !Platform.isPad) return null;
  hydrateWorkspaceSelections();
  const thread = selections.threads;
  if (thread) {
    solus.pressSession(thread.environmentId, thread.threadId);
    holdSessionOpening(thread.environmentId, thread.threadId);
  }
  if (!workspaceHasColumns()) {
    await firstNativeLayoutMetrics(NATIVE_METRICS_TIMEOUT_MS);
  }
  if (!thread || !workspaceHasColumns() || !workspaceSelectionCheck.thread(thread)) return null;
  return `${Linking.createURL("/")}threads/${encodeURIComponent(thread.environmentId)}/${encodeURIComponent(thread.threadId)}`;
}

export function firstWorkspaceDetailOpen(navigation: RootStackNavigation) {
  const state = rootStackState(navigation);
  if (!state) return false;
  const { workspace, overlays } = workspaceRoutesOf(state.routes.slice(0, state.index + 1));
  const list = (name: string | undefined) => name === "Home" || name === "Settings";
  return overlays.length === 0 && !list(workspace.at(-1)?.name) && list(workspace.at(-2)?.name);
}
