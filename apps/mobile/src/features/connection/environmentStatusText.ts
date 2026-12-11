import { msg } from "gt-react-native";
import type { HostReadiness } from "@solus/client-core/host-readiness";

import { m, type MessageResolver } from "../../i18n/messages";

export function environmentStatusText(readiness: HostReadiness, resolve: MessageResolver = m): string {
  switch (readiness) {
    case "ready":
      return resolve(msg("Connected", { $context: "connection status" }));
    case "checking":
    case "reconnecting":
      return resolve(msg("Connecting..."));
    case "unreachable":
    case "refused":
    case "gone":
      return resolve(msg("Offline", { $context: "connection status" }));
  }
}
