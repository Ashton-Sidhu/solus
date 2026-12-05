import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

export const linkedEnvironmentPrefillAtom = Atom.make<{
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly host: string | null;
} | null>(null).pipe(Atom.withLabel("linked-environment-prefill"));
