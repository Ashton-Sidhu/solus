import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { AwayHostCardModel } from "./awayHostCardContent";
import type { HostConnectionPhase } from "./floating-working-status";

export type ThreadContentPresentation =
  | { readonly kind: "ready" }
  | { readonly kind: "loading" }
  | {
      readonly kind: "unavailable";
      readonly title: string;
      readonly detail: string;
    }
  | { readonly kind: "away-host"; readonly card: AwayHostCardModel };

export function projectThreadContentPresentation(input: {
  readonly hasDetail: boolean;
  readonly detailError: string | null;
  readonly connectionState: HostConnectionPhase;
  readonly resolve?: MessageResolver;
}): ThreadContentPresentation {
  const resolve = input.resolve ?? m;
  if (input.hasDetail) {
    return { kind: "ready" };
  }
  if (input.detailError !== null) {
    return {
      kind: "unavailable",
      title: resolve(msg("Could not load conversation")),
      detail: input.detailError,
    };
  }
  if (input.connectionState !== "offline") {
    return { kind: "loading" };
  }
  return {
    kind: "unavailable",
    title: resolve(msg("Messages not cached")),
    detail: resolve(msg("Reconnect this environment to load the conversation.")),
  };
}

export function threadSyncStatusLabel(
  presentation: ThreadContentPresentation["kind"],
  hasError: boolean,
  resolve: MessageResolver = m,
): string | null {
  if (presentation === "ready") {
    return hasError ? resolve(msg("Could not sync messages")) : resolve(msg("Syncing messages…"));
  }
  return presentation === "loading" ? resolve(msg("Loading messages…")) : null;
}
