import type { SolusApp } from "@solus-mobile/app/solus-app";
import { threadTitle } from "@solus-mobile/features/threads/threadListV2";
import { deliveryFor } from "@solus/client-core/notifications/announcer";
import { withLatestSessionRead, type SessionView } from "@solus/contracts/session-state";
import type { AttentionEntry, AttentionKind } from "@solus/contracts/attention-types";
import { subjectKey, type NotificationKind } from "@solus/contracts/notifications";
import * as Notifications from "expo-notifications";
import { AppState, Platform } from "react-native";

import { agentActivityDeepLink } from "../live-activity/agent-activity-model";
import { setupAgentAlertChannels } from "./notificationPermissions";
import { isAgentThreadOnScreen } from "./notificationNavigation";

const MAX_RECENT_ALERTS = 256;

const ALERT_TITLE: { readonly [Kind in AttentionKind]: string } = {
  needs_approval: "Needs approval",
  question: "Needs input",
  failed: "Session failed",
  finished: "Turn finished",
};

const NOTIFICATION_KIND = {
  needs_approval: "session.approval_requested",
  question: "session.question_asked",
  failed: "session.failed",
  finished: "session.finished",
} as const satisfies Record<AttentionKind, NotificationKind>;

interface AgentAlertSource {
  readonly sessionCache: Pick<SolusApp["sessionCache"], "scope">;
  readonly threadList: Pick<SolusApp["threadList"], "changes" | "facts">;
  readonly threads: Pick<SolusApp["threads"], "thread">;
  readonly personal: Pick<SolusApp["personal"], "current">;
}

function skipResultAlert(
  entry: AttentionEntry,
  key: string,
  facts: ReturnType<AgentAlertSource["threadList"]["facts"]>,
  savedView: SessionView | null | undefined,
): boolean {
  if (entry.kind !== "finished" && entry.kind !== "failed") return false;
  const current = facts.views.get(key);
  const view = current ? withLatestSessionRead(current, savedView) : savedView;
  if (entry.kind === "finished" && (view?.snoozedUntil ?? 0) > entry.since) return true;
  return (view?.viewedAt ?? 0) >= entry.since;
}

export function installSolusAgentAlerts(app: AgentAlertSource): () => void {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return () => {};
  void setupAgentAlertChannels().catch(() => {});
  let scope = app.sessionCache.scope();
  let startedAt = Date.now();
  let lastAttention = app.threadList.facts().attention;
  const recentAlerts = new Set<string>();
  return app.threadList.changes.subscribe(() => {
    const nextScope = app.sessionCache.scope();
    const facts = app.threadList.facts();
    const attention = facts.attention;
    if (nextScope !== scope) {
      scope = nextScope;
      startedAt = Date.now();
      lastAttention = attention;
      recentAlerts.clear();
      return;
    }
    if (attention === lastAttention) return;
    lastAttention = attention;
    const settings = app.personal.current().notifications;
    for (const [key, entry] of attention ?? []) {
      if (entry.since < startedAt) continue;
      const identifier = JSON.stringify([key, entry.kind, entry.since]);
      if (recentAlerts.has(identifier)) continue;
      recentAlerts.add(identifier);
      if (recentAlerts.size > MAX_RECENT_ALERTS) {
        const oldest = recentAlerts.values().next();
        if (!oldest.done) recentAlerts.delete(oldest.value);
      }
      const foreground = AppState.currentState === "active";
      const hostId = key.slice(0, key.indexOf("\u0000"));
      const thread = app.threads.thread(hostId, entry.sessionId);
      if (skipResultAlert(entry, key, facts, thread?.record.view)) continue;
      const deepLink = agentActivityDeepLink(hostId, entry.sessionId);
      const delivery = deliveryFor(NOTIFICATION_KIND[entry.kind], settings, {
        isForeground: foreground,
        isLookingAt: foreground && isAgentThreadOnScreen(deepLink),
        isMuted: settings.muted.includes(
          subjectKey({ kind: "session", sessionId: entry.sessionId }),
        ),
      });
      if (!delivery.includes(foreground ? "toast" : "system")) continue;
      const sound = !entry.silent && delivery.includes("sound");
      void Notifications.scheduleNotificationAsync({
        identifier,
        content: {
          title: ALERT_TITLE[entry.kind],
          body: thread ? threadTitle(thread.record) : undefined,
          sound,
          data: { deepLink, silent: !sound, ephemeral: foreground },
        },
        trigger:
          Platform.OS === "android"
            ? { channelId: sound ? "agent-alerts" : "agent-alerts-silent" }
            : null,
      }).catch(() => {});
    }
  });
}
