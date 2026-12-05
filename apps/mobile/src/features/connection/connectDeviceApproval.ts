import type { PairApprovalRequest } from "@solus/contracts/add-machine";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";

export interface ConnectDeviceApprovalPrompt {
  readonly pairingLinkId: string;
  readonly requestId: string;
  readonly title: string;
  readonly message: string;
}

export function pairApprovalPrompts(input: {
  readonly hostId: string;
  readonly hostLabel: string;
  readonly approvals: ReadonlyArray<PairApprovalRequest>;
  readonly shownIds: ReadonlySet<string>;
  readonly now: number;
}): ReadonlyArray<ConnectDeviceApprovalPrompt> {
  return input.approvals
    .filter(
      (request) =>
        request.expiresAt > input.now &&
        !input.shownIds.has(`${input.hostId}:${request.requestId}`),
    )
    .sort((left, right) => left.requestedAt - right.requestedAt)
    .map((request) => ({
      pairingLinkId: `${input.hostId}:${request.requestId}`,
      requestId: request.requestId,
      title: m(msg("Approve this machine?")),
      message: m(
        msg(
          "{device} at {address} wants to pair with {host}. It shows check code {code}. Approve it only if that code matches.",
          {
            device: request.deviceLabel,
            address: request.fromAddress,
            host: input.hostLabel,
            code: request.checkCode,
          },
        ),
      ),
    }));
}

export function createApprovalPromptQueue<P extends { readonly pairingLinkId: string }>(
  present: (prompt: P, answer: (outcome: "done" | "retry" | "later") => void) => void,
) {
  const known = new Set<string>();
  const waiting: P[] = [];
  let showing: { readonly prompt: P; dropped: boolean } | null = null;
  const next = () => {
    if (showing) return;
    const prompt = waiting.shift();
    if (prompt === undefined) return;
    const current = { prompt, dropped: false };
    showing = current;
    let answered = false;
    present(prompt, (outcome) => {
      if (answered) return;
      answered = true;
      showing = null;
      if (outcome !== "done" && !current.dropped) waiting.unshift(prompt);
      if (outcome !== "later") next();
    });
  };
  return {
    known: known as ReadonlySet<string>,
    drop(matches: (prompt: P) => boolean) {
      if (showing && matches(showing.prompt)) {
        showing.dropped = true;
        known.delete(showing.prompt.pairingLinkId);
      }
      for (let index = waiting.length - 1; index >= 0; index--) {
        const prompt = waiting[index]!;
        if (!matches(prompt)) continue;
        waiting.splice(index, 1);
        known.delete(prompt.pairingLinkId);
      }
    },
    offer(prompts: ReadonlyArray<P>) {
      for (const prompt of prompts) {
        if (known.has(prompt.pairingLinkId)) continue;
        known.add(prompt.pairingLinkId);
        waiting.push(prompt);
      }
      next();
    },
  };
}
