// @effect-diagnostics globalTimers:off - The release timer runs in web and native clients, outside an Effect runtime.
import type { EnvironmentId, OrchestrationV2ShellSnapshot } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { AVAILABLE_CONNECTION_STATE, type SupervisorConnectionState } from "../connection/model.ts";
import { presentConnectionState } from "../connection/presentation.ts";
import { type EnvironmentCatalogState, enabledEnvironmentIds } from "./connections.ts";
import type { EnvironmentShellState, EnvironmentShellStatus } from "./shell.ts";

export const STEADY_SHELL_RELEASE_WINDOW_MS = 250;

export interface SteadyShellInput<S = OrchestrationV2ShellSnapshot> {
  readonly environmentId: EnvironmentId;
  readonly snapshot: S | null;
  readonly serverSequence: number | null;
  readonly status: EnvironmentShellStatus;
  readonly generation: number;
  readonly connecting: boolean;
  readonly rowActions: number;
}

interface SteadyShell<S> {
  readonly shown: S | null;
  readonly shownSequence: number | null;
  readonly shownGeneration: number;
  readonly following: boolean;
  readonly caughtUp: boolean;
  readonly rowActions: number;
}

export interface SteadyShellsState<S = OrchestrationV2ShellSnapshot> {
  readonly shells: ReadonlyMap<EnvironmentId, SteadyShell<S>>;
  readonly releaseAt: number | null;
}

export const EMPTY_STEADY_SHELLS_STATE: SteadyShellsState<never> = { shells: new Map<EnvironmentId, SteadyShell<never>>(), releaseAt: null };

export function stepSteadyShells<S>(
  previous: SteadyShellsState<S>,
  inputs: ReadonlyArray<SteadyShellInput<S>>,
  now: number,
  windowMs = STEADY_SHELL_RELEASE_WINDOW_MS,
): SteadyShellsState<S> {
  const shells = new Map<EnvironmentId, SteadyShell<S>>();
  const waiting: Array<SteadyShellInput<S>> = [];
  let othersOweRows = false;
  const show = (
    input: SteadyShellInput<S>,
    caughtUp: boolean,
    current: SteadyShell<S> | undefined,
  ): SteadyShell<S> => ({
    shown: input.snapshot,
    shownSequence: input.serverSequence,
    shownGeneration: input.generation,
    following: input.status === "live",
    caughtUp,
    rowActions:
      input.status === "live" || current === undefined ? input.rowActions : current.rowActions,
  });
  const keep = (input: SteadyShellInput<S>, next: SteadyShell<S>, current: SteadyShell<S> | undefined) => {
    othersOweRows ||= input.status === "synchronizing" && input.connecting && !next.caughtUp;
    const same =
      current !== undefined &&
      current.shown === next.shown &&
      current.shownSequence === next.shownSequence &&
      current.shownGeneration === next.shownGeneration &&
      current.following === next.following &&
      current.caughtUp === next.caughtUp &&
      current.rowActions === next.rowActions;
    shells.set(input.environmentId, same ? current : next);
  };
  for (const input of inputs) {
    const current = previous.shells.get(input.environmentId);
    const synchronizing = input.status === "synchronizing";
    if (current === undefined) {
      keep(input, show(input, false, current), current);
      continue;
    }
    const newSnapshot = input.generation > current.shownGeneration;
    const local =
      current.shown === null || (input.serverSequence === current.shownSequence && !newSnapshot);
    const userActed = input.rowActions !== current.rowActions;
    if (local || userActed || (input.status === "live" && current.following)) {
      const caughtUp = synchronizing && (current.caughtUp || newSnapshot);
      keep(input, show(input, caughtUp, current), current);
    } else if (!synchronizing || newSnapshot) {
      waiting.push(input);
      shells.set(input.environmentId, current);
    } else {
      keep(input, { ...current, following: false }, current);
    }
  }

  let releaseAt: number | null = null;
  if (waiting.length > 0) {
    releaseAt = previous.releaseAt ?? now + windowMs;
    if (!othersOweRows || now >= releaseAt) {
      releaseAt = null;
      for (const input of waiting) {
        const current = shells.get(input.environmentId);
        shells.set(input.environmentId, show(input, input.status === "synchronizing", current));
      }
    }
  }

  const unchanged =
    releaseAt === previous.releaseAt &&
    shells.size === previous.shells.size &&
    [...shells].every(([environmentId, shell]) => previous.shells.get(environmentId) === shell);
  return unchanged ? previous : { shells, releaseAt };
}

export function createSteadyShellAtoms<E>(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly snapshotAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<OrchestrationV2ShellSnapshot | null>;
  readonly shellStateAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
  readonly rowActionsAtom: (environmentId: EnvironmentId) => Atom.Atom<number>;
  readonly connectionStateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<SupervisorConnectionState, E>>;
}) {
  const now = () => {
    // @effect-diagnostics-next-line globalDate:off - The release window is wall-clock time.
    return Date.now();
  };
  let state: SteadyShellsState = EMPTY_STEADY_SHELLS_STATE;
  const stateAtom = Atom.make((get) => {
    const inputs: Array<SteadyShellInput> = [];
    for (const environmentId of enabledEnvironmentIds(get(input.catalogValueAtom))) {
      const snapshot = get(input.snapshotAtom(environmentId));
      const shell = get(input.shellStateAtom(environmentId));
      const connection = AsyncResult.getOrElse(
        get(input.connectionStateAtom(environmentId)),
        () => AVAILABLE_CONNECTION_STATE,
      );
      const phase =
        connection === AVAILABLE_CONNECTION_STATE
          ? "connecting"
          : presentConnectionState(connection).phase;
      inputs.push({
        environmentId,
        snapshot,
        serverSequence: snapshot?.snapshotSequence ?? null,
        status: shell.status,
        generation: shell.generation,
        connecting: phase === "connecting" || phase === "connected",
        rowActions: get(input.rowActionsAtom(environmentId)),
      });
    }
    state = stepSteadyShells(state, inputs, now());
    if (state.releaseAt !== null) {
      const timer = setTimeout(() => get.refreshSelf(), Math.max(0, state.releaseAt - now()));
      get.addFinalizer(() => clearTimeout(timer));
    }
    return state;
  }).pipe(Atom.withLabel("steady-shells"));

  const snapshotAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get): OrchestrationV2ShellSnapshot | null =>
        get(stateAtom).shells.get(environmentId)?.shown ?? null,
    ).pipe(Atom.withLabel(`steady-shell-snapshot:${environmentId}`)),
  );

  const holdingAtom = Atom.make((get) => {
    const { shells } = get(stateAtom);
    for (const environmentId of enabledEnvironmentIds(get(input.catalogValueAtom))) {
      if (shells.get(environmentId)?.shown !== get(input.snapshotAtom(environmentId))) return true;
    }
    return false;
  }).pipe(Atom.withLabel("steady-shells-holding"));

  return {
    snapshotAtom,
    holdingAtom,
  };
}
