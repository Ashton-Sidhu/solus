import type { NavigationState, PartialState } from "@react-navigation/native";
import { CommonActions, StackActions } from "@react-navigation/native";
import { pairHost } from "@solus-mobile/features/hosts/pair-host";
import { Listeners } from "@solus-mobile/lib/listeners";
import { settle } from "@solus-mobile/lib/settle";

import { findLinkedRoute, updateLinkedRoute } from "../../lib/appLinking";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { solus } from "../../runtime";
import { leaveSettingsPage } from "../settings/settings-navigation";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { parsePairingUrl } from "./pairing";

export type DevAutoConnectAttempt =
  | { readonly pairingUrl: string; readonly status: "connecting" }
  | { readonly pairingUrl: string; readonly status: "failed"; readonly error: string | null };

export const devAutoConnectChanges = new Listeners();

let devAutoConnectAttempt: DevAutoConnectAttempt | null = null;

export function readDevAutoConnectAttempt(): DevAutoConnectAttempt | null {
  return devAutoConnectAttempt;
}

function setDevAutoConnectAttempt(attempt: DevAutoConnectAttempt | null): void {
  if (attempt === devAutoConnectAttempt) return;
  devAutoConnectAttempt = attempt;
  devAutoConnectChanges.notify();
}

export function autoConnectReport(
  attempt: DevAutoConnectAttempt | null,
  routePairingUrl: string,
  dismissed: boolean,
): { readonly connecting: boolean; readonly error: string | null } {
  if (attempt === null || routePairingUrl.length === 0 || attempt.pairingUrl !== routePairingUrl) {
    return { connecting: false, error: null };
  }
  if (attempt.status === "connecting") return { connecting: true, error: null };
  return { connecting: false, error: dismissed ? null : attempt.error };
}

const PAIRING_FORM_ROUTES = ["ConnectionsNew", "SettingsEnvironmentNew"];

function isAutoConnectFlag(value: unknown): boolean {
  return value === "1" || value === "true";
}

async function connect(pairingUrl: string) {
  const attempt: DevAutoConnectAttempt = { pairingUrl, status: "connecting" };
  setDevAutoConnectAttempt(attempt);
  const { host, code } = parsePairingUrl(pairingUrl);
  const outcome = await settle(() => pairHost(solus, { address: host, code, syncSettings: null }));
  if (devAutoConnectAttempt !== attempt) return;
  if (!outcome.ok) {
    setDevAutoConnectAttempt({
      pairingUrl,
      status: "failed",
      error: outcome.error instanceof Error ? outcome.error.message : null,
    });
    return;
  }
  whenRootNavigationReady(() => {
    if (devAutoConnectAttempt !== attempt) return;
    setDevAutoConnectAttempt(null);
    const current = rootNavigationRef.getCurrentRoute()?.name;
    if (current === undefined || !PAIRING_FORM_ROUTES.includes(current)) return;
    if (!rootNavigationRef.canGoBack()) rootNavigationRef.dispatch(StackActions.replace("Home"));
    else leaveSettingsPage(rootNavigationRef, workspaceHasColumns(), "SettingsEnvironments");
  });
}

export function withoutPairingTarget(
  state: PartialState<NavigationState> | undefined,
): PartialState<NavigationState> | undefined {
  return updateLinkedRoute(state, PAIRING_FORM_ROUTES, (route) => {
    if (route.params === undefined || !("routeFor" in route.params)) return route;
    const { routeFor: _routeFor, ...params } = route.params as { readonly routeFor?: unknown };
    return { ...route, params };
  });
}

export function startDevAutoConnect(
  state: PartialState<NavigationState> | undefined,
): PartialState<NavigationState> | undefined {
  if (!__DEV__) return state;
  const route = findLinkedRoute(state, PAIRING_FORM_ROUTES);
  if (route === undefined) return state;
  const params = (route.params ?? {}) as {
    readonly autoConnect?: unknown;
    readonly pairingUrl?: unknown;
  };
  const pairingUrl = typeof params.pairingUrl === "string" ? params.pairingUrl.trim() : "";
  if (isAutoConnectFlag(params.autoConnect) && pairingUrl.length > 0) {
    void connect(pairingUrl);
  } else {
    setDevAutoConnectAttempt(null);
  }
  return state;
}

export function pairingFormLinkAction(
  link: PartialState<NavigationState>,
  current: NavigationState | undefined,
) {
  const linked = findLinkedRoute(link, PAIRING_FORM_ROUTES);
  const open = current?.routes[current.index];
  if (!linked || !current || !open || !PAIRING_FORM_ROUTES.includes(open.name)) return undefined;
  return {
    ...CommonActions.replaceParams(linked.params ?? {}),
    source: open.key,
    target: current.key,
  };
}
