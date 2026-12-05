import { noIssuePicks } from "@t3tools/client-runtime/issue-selection";
import type { IssueAssigneeCandidate, IssueLabelCandidate } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";


const IDLE_TTL_MS = 60_000;

export const issueLabelPicksFamily = Atom.family((_issueKey: string) =>
  Atom.make(noIssuePicks<IssueLabelCandidate>()).pipe(Atom.setIdleTTL(IDLE_TTL_MS)),
);

export const issueAssigneePicksFamily = Atom.family((_issueKey: string) =>
  Atom.make(noIssuePicks<IssueAssigneeCandidate>()).pipe(Atom.setIdleTTL(IDLE_TTL_MS)),
);
