import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { isNewTaskDraftKey } from "../../state/new-task-draft-key";
import {
  draftRouteIdentity,
  isDraftThreadRoute,
  type NewTaskDraftRouteParams,
} from "./thread-route-state";

export const INACTIVE_FLOW_KEY = "inactive";

export function newTaskFlowKey(route: {
  readonly key: string;
  readonly params?: object;
}): string | undefined {
  const draft = (route.params as { draft?: NewTaskDraftRouteParams } | undefined)?.draft;
  return draft ? `${route.key}:${draftRouteIdentity(draft)}` : undefined;
}

export interface NewTaskFlowState {
  readonly environmentId: EnvironmentId | null;
  readonly projectKey: string | null;
  readonly draftKey: string | null;
  readonly submitting: boolean;
  readonly expandedProvider: string | null;
}

export const INITIAL_NEW_TASK_FLOW_STATE: NewTaskFlowState = {
  environmentId: null,
  projectKey: null,
  draftKey: null,
  submitting: false,
  expandedProvider: null,
};


const flowStatesAtom = Atom.make<Readonly<Record<string, NewTaskFlowState>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:new-task-flows"),
);

export const newTaskFlowStateAtom = Atom.family((flowKey: string) =>
  Atom.make((get) => get(flowStatesAtom)[flowKey] ?? INITIAL_NEW_TASK_FLOW_STATE).pipe(
    Atom.withLabel("mobile:new-task-flow"),
  ),
);

export function readNewTaskFlowState(flowKey: string): NewTaskFlowState {
  return appAtomRegistry.get(flowStatesAtom)[flowKey] ?? INITIAL_NEW_TASK_FLOW_STATE;
}

export function updateNewTaskFlowState(flowKey: string, patch: Partial<NewTaskFlowState>): void {
  const flows = appAtomRegistry.get(flowStatesAtom);
  appAtomRegistry.set(flowStatesAtom, {
    ...flows,
    [flowKey]: { ...(flows[flowKey] ?? INITIAL_NEW_TASK_FLOW_STATE), ...patch },
  });
}

export type RouteDraftResolution =
  | { readonly kind: "none" }
  | { readonly kind: "pending" }
  | { readonly kind: "missing" }
  | { readonly kind: "pickProject" }
  | { readonly kind: "open"; readonly flow: NewTaskFlowState };

export function resolveRouteDraft(input: {
  readonly flow: NewTaskFlowState;
  readonly routeDraftId: string | undefined;
  readonly draftsLoaded: boolean;
  readonly stamp:
    | { readonly environmentId: EnvironmentId; readonly projectId: ProjectId }
    | undefined;
  readonly projects: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly id: ProjectId;
  }>;
  readonly stampedEnvironmentLoading: boolean;
}): RouteDraftResolution {
  const { routeDraftId, stamp } = input;
  if (routeDraftId === undefined || input.flow.draftKey !== null) return { kind: "none" };
  if (!input.draftsLoaded) return { kind: "pending" };
  if (!isNewTaskDraftKey(routeDraftId) || stamp === undefined) return { kind: "missing" };
  const loaded = input.projects.some(
    (project) => project.environmentId === stamp.environmentId && project.id === stamp.projectId,
  );
  if (!loaded)
    return input.stampedEnvironmentLoading ? { kind: "pending" } : { kind: "pickProject" };
  return {
    kind: "open",
    flow: {
      ...input.flow,
      environmentId: stamp.environmentId,
      projectKey: scopedProjectKey(stamp.environmentId, stamp.projectId),
      draftKey: routeDraftId,
    },
  };
}

export function stampedEnvironmentProjectsLoading(input: {
  readonly connectionsReady: boolean;
  readonly connectionState: EnvironmentConnectionPhase | null;
  readonly shellCacheRead: boolean;
  readonly shellStatus: EnvironmentShellStatus;
  readonly shellHasError: boolean;
}): boolean {
  if (input.shellHasError) return false;
  if (!input.connectionsReady) return true;
  if (input.connectionState === null) return false;
  if (!input.shellCacheRead) return true;
  if (input.connectionState === "connecting") return true;
  if (input.connectionState !== "connected") return false;
  return input.shellStatus === "synchronizing" || input.shellStatus === "empty";
}

interface NavigationRoutes {
  readonly routes: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly params?: object;
  }>;
}

export function liveNewTaskFlowKeys(state: NavigationRoutes): ReadonlySet<string> {
  return new Set(
    state.routes.flatMap((route) => {
      const flowKey = isDraftThreadRoute(route) ? newTaskFlowKey(route) : undefined;
      return flowKey === undefined ? [] : [flowKey];
    }),
  );
}

export function pruneNewTaskFlowStates(state: NavigationRoutes): void {
  const flows = appAtomRegistry.get(flowStatesAtom);
  const live = liveNewTaskFlowKeys(state);
  const kept = Object.entries(flows).filter(([flowKey]) => live.has(flowKey));
  if (kept.length === Object.keys(flows).length) return;
  appAtomRegistry.set(flowStatesAtom, Object.fromEntries(kept));
}
