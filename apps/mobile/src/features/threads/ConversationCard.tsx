import { ThreadMarkdownVideo } from "./ThreadMarkdownVideo";
import { BrowserCaptureAttachButton } from "../browser/BrowserCaptureAttachButton";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { TranscriptItem } from "@solus-mobile/features/conversation/lib/transcript-model";
import { mayWorkLocallyDuringSetup } from "@solus/contracts/setup-card";
import { RequestActionButton } from "@solus-mobile/features/threads/RequestActionButton";
import { WorkLogBlock, WorkLogIconSlot, WorkLogLabel, WorkLogPressable } from "./work-log-layout";
import { SymbolView } from "../../components/ui/AppSymbol";
import { browserSnapshotLabel } from "@solus/client-core/browser-snapshot-label";
import { handoffDividerText } from "@solus-mobile/features/conversation/lib/provider-handoff";
import { ThreadMcpApp } from "@solus-mobile/features/threads/ThreadMcpApp";
import { WorktreeOfferCard } from "@solus-mobile/features/threads/WorktreeOfferCard";
import { AppText } from "../../components/ui/AppText";
import { ConversationMedia, conversationImageSource } from "./ConversationMedia";
import { TranscriptQuestion } from "./RequestCards";
import { syncSetupCardView } from "@solus-mobile/features/conversation/lib/session-continuation";
import { sessionSyncNames } from "./session-continuation";
import { PlanCard } from "./PlanCard";

function Details({
  title,
  subtitle,
  icon = "terminal",
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: "terminal" | "server.rack" | "arrow.triangle.branch";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <WorkLogBlock>
      <WorkLogPressable
        accessibilityRole="button"
        accessibilityLabel={[title, subtitle].filter(Boolean).join(", ")}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
      >
        <WorkLogIconSlot>
          <SymbolView name={icon} size={14} tintColorClassName="accent-icon-muted" />
        </WorkLogIconSlot>
        <WorkLogLabel>{title}</WorkLogLabel>
        <SymbolView name={open ? "chevron.up" : "chevron.down"} size={11} tintColorClassName="accent-icon-muted" />
      </WorkLogPressable>
      {open && <View className="ml-7 gap-2 pb-2">
        {subtitle ? <AppText className="text-xs text-foreground-muted">{subtitle}</AppText> : null}
        {children}
      </View>}
    </WorkLogBlock>
  );
}

export function ConversationCard({ store, item }: { store: ConversationStore; item: Exclude<TranscriptItem, { kind: "inline_html" | "answer" | "tool" | "review" | "automation" | "task" | "update" }> }) {
  switch (item.kind) {
    case "user":
      return (
        <View>
          {item.delivery === "failed" && (
            <View>
              <AppText accessibilityRole="alert">{item.error ?? "Message failed to send."}</AppText>
              {store.controller.mayDrive && (
                <RequestActionButton
                  label="Retry message"
                  onPress={() => void store.controller.retry(item.id)}
                />
              )}
            </View>
          )}
        </View>
      );
    case "mcp_app":
      return <ThreadMcpApp store={store} id={item.id} />;
    case "image":
      return (
        <ConversationMedia
          store={store}
          label="Image"
          source={conversationImageSource(item.path)}
        />
      );
    case "browser_snapshot":
      return (
        <View className="gap-1">
        <ConversationMedia
          store={store}
          label={browserSnapshotLabel(item.snapshot)}
          source={{ assetId: item.snapshot.assetId }}
        />
        {store.controller.mayDrive && (
          <BrowserCaptureAttachButton
            hostId={store.controller.hostId}
            sessionId={store.controller.run.sessionId}
            capture={item.snapshot}
          />
        )}
        </View>
      );
    case "browser_recording":
      return (
        <View className="gap-2">
          <ThreadMarkdownVideo source={{
            type: "media",
            environmentId: store.controller.hostId,
            name: item.recording.title || "Browser recording",
            mimeType: "video/mp4",
            resource: { _tag: "attachment", attachmentId: item.recording.assetId },
          }} />
          {store.controller.mayDrive && (
            <BrowserCaptureAttachButton
              hostId={store.controller.hostId}
              sessionId={store.controller.run.sessionId}
              capture={item.recording}
            />
          )}
        </View>
      );
    case "host_question":
      return <TranscriptQuestion store={store} question={item.question} />;
    case "plan":
      return <PlanCard store={store} plan={item} history />;
    case "worktree_offer":
      return <WorktreeOfferCard store={store} offer={item} />;
    case "setup": {
      const card = syncSetupCardView(item.card, sessionSyncNames(store));
      return (
        <Details title={card.title} subtitle={card.status} icon={card.icon === "git-branch" ? "arrow.triangle.branch" : "server.rack"}>
          {card.steps.map((step) => (
            <View key={step.id}>
              <AppText>
                {[
                  step.label,
                  step.status,
                  step.percent !== undefined ? step.percent + "%" : null,
                  step.detail,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </AppText>
              { }
              {step.substeps?.map((substep) => (
                <AppText key={substep.id} className="pl-4 text-foreground-secondary">
                  {[substep.label, substep.status, substep.percent !== undefined ? substep.percent + "%" : null, substep.detail].filter(Boolean).join(" · ")}
                </AppText>
              ))}
            </View>
          ))}
          {card.output?.length ? (
            <AppText selectable className="font-mono text-xs">
              {card.output.join("\n")}
            </AppText>
          ) : null}
          {store.controller.mayDrive &&
            item.card.recovery === "worktree" &&
            item.card.status === "error" && (
              <RequestActionButton
                label="Retry setup"
                onPress={() => void store.controller.recoverWorktreeSetup(item.id, false)}
              />
            )}
          {store.controller.mayDrive &&
            (mayWorkLocallyDuringSetup(item.card) ||
              (item.card.status === "error" && item.card.recovery === "worktree")) && (
              <RequestActionButton
                label="Work locally"
                tone="secondary"
                onPress={() => void store.controller.recoverWorktreeSetup(item.id, true)}
              />
            )}
          {store.controller.mayDrive && card.recovery === "sync" && card.status === "error" && (
            <RequestActionButton
              label="Retry"
              onPress={() => void store.controller.retrySessionSync(item.id)}
            />
          )}
          {store.controller.mayDrive && item.card.status === "active" && (
            <RequestActionButton
              label="Cancel setup"
              tone="secondary"
              onPress={() => void store.controller.stop()}
            />
          )}
        </Details>
      );
    }
    case "handoff":
      return (
        <AppText className="my-2 text-xs text-foreground-muted">
          {handoffDividerText(item.activity)}
        </AppText>
      );
    default:
      return null;
  }
}
