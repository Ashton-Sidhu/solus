import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { VcsRef } from "@t3tools/client-runtime/state/vcs";
import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";

export type BranchCheckoutResult = AtomCommandResult<VcsRef, unknown>;
type BranchCheckoutFailure = Extract<BranchCheckoutResult, { readonly _tag: "Failure" }>;

export interface BranchCheckoutRequest {
  readonly flowKey: string;
  readonly routeKey: string;
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly branch: string;
  readonly worktreePath: string | null;
}


const RequestKey = Schema.fromJsonString(
  Schema.Tuple([
    Schema.String,
    Schema.String,
    Schema.NullOr(EnvironmentId),
    Schema.NullOr(Schema.String),
    Schema.String,
    Schema.NullOr(Schema.String),
  ]),
);
const encodeRequestKey = Schema.encodeSync(RequestKey);
const decodeRequestKey = Schema.decodeSync(RequestKey);

export function branchCheckoutRequestKey(request: BranchCheckoutRequest): string {
  return encodeRequestKey([
    request.flowKey,
    request.routeKey,
    request.environmentId,
    request.workspaceRoot,
    request.branch,
    request.worktreePath,
  ]);
}

function requestFromKey(key: string): BranchCheckoutRequest {
  const [flowKey, routeKey, environmentId, workspaceRoot, branch, worktreePath] =
    decodeRequestKey(key);
  return { flowKey, routeKey, environmentId, workspaceRoot, branch, worktreePath };
}

interface CheckoutEntry {
  readonly request: BranchCheckoutRequest;
  readonly checkout: Promise<BranchCheckoutResult>;
  readonly release: () => void;
  abandoned: boolean;
}

export function makeNewTaskBranchCheckouts(deps: {
  readonly run: (request: BranchCheckoutRequest) => Promise<BranchCheckoutResult>;
  readonly holdNavigation: (operation: Promise<unknown>) => void;
  readonly onFailure: (request: BranchCheckoutRequest, result: BranchCheckoutFailure) => void;
}) {
  let tail: Promise<unknown> = Promise.resolve();
  const entries = new Map<string, CheckoutEntry>();

  function abandon(key: string, entry: CheckoutEntry): void {
    entry.abandoned = true;
    entry.release();
    entries.delete(key);
  }

  function start(key: string): Promise<BranchCheckoutResult> {
    const existing = entries.get(key);
    if (existing) return existing.checkout;
    const request = requestFromKey(key);
    for (const [otherKey, other] of entries) {
      if (other.request.flowKey === request.flowKey) abandon(otherKey, other);
    }
    const released = Promise.withResolvers<void>();
    const checkout = tail.then(() => deps.run(request));
    tail = checkout.catch(() => undefined);
    const entry: CheckoutEntry = { request, checkout, release: released.resolve, abandoned: false };
    entries.set(key, entry);
    const handled = checkout.then(async (result) => {
      if (result._tag === "Success") return;
      await released.promise;
      if (!entry.abandoned) deps.onFailure(request, result);
    });
    deps.holdNavigation(Promise.allSettled([handled, released.promise]));
    return checkout;
  }

  return {
    atom: Atom.family((key: string) =>
      Atom.make(Effect.promise(() => start(key))).pipe(
        Atom.withLabel("mobile:new-task-branch-checkout"),
      ),
    ),
    release(key: string): void {
      entries.get(key)?.release();
    },
    prune(liveFlowKeys: ReadonlySet<string>): void {
      for (const [key, entry] of entries) {
        if (!liveFlowKeys.has(entry.request.flowKey)) abandon(key, entry);
      }
    },
  };
}
