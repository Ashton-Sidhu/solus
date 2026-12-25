import type { ConversationMeta } from "@solus-mobile/features/conversation/conversation-store";
import type { AgentGroupRow as AgentGroupFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import { useTranscriptItems } from "@solus-mobile/features/threads/use-transcript-items";
import { useGT } from "gt-react-native";
import { memo, useMemo } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { GROUP_GLYPHS } from "../state-marks";
import { GroupStatusGlyph } from "../StateMark";
import { WorkLogBlock } from "../work-log-layout";
import { useFeedRowScope } from "./feed-row-scope";
import {
  isWorkAgentActive,
  type WorkAgent,
  workAgentOf,
  workAgentsSummaryStatus,
} from "./work-agent";
import {
  WorkAgentElapsed,
  WorkAgentLine,
  WorkAgentProviderIcon,
} from "./work-agent-line";
import type { WorkRowEnvironment } from "./work-environment";
import { useOptionalConversationMeta } from "./work-meta";

const selectSessionProvider = (meta: ConversationMeta) => meta.run.provider;

function useStatusSummary(agents: ReadonlyArray<WorkAgent>): string {
  const gt = useGT();
  let working = 0;
  let done = 0;
  let failed = 0;
  let stopped = 0;
  for (const agent of agents) {
    if (isWorkAgentActive(agent.status)) working += 1;
    else if (agent.status === "completed") done += 1;
    else if (agent.status === "failed") failed += 1;
    else stopped += 1;
  }
  return [
    working > 0 ? gt("{count} working", { count: working }) : null,
    done > 0 ? gt("{count} done", { count: done }) : null,
    failed > 0 ? gt("{count} failed", { count: failed }) : null,
    stopped > 0 ? gt("{count} stopped", { count: stopped }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export const AgentGroupRow = memo(function AgentGroupRow(props: {
  readonly row: AgentGroupFeedRow;
  readonly env: WorkRowEnvironment;
}) {
  const { row, env } = props;
  const gt = useGT();
  const scope = useFeedRowScope();
  const items = useTranscriptItems(scope.items, row.itemIds);
  const sessionProvider = useOptionalConversationMeta(scope.store, selectSessionProvider, null);
  const agents = useMemo(
    () =>
      items.flatMap((item) =>
        item.kind === "agent" || (item.kind === "tool" && item.subagent)
          ? [workAgentOf(item, sessionProvider)]
          : [],
      ),
    [items, sessionProvider],
  );
  const expansionKey = `agent-group:${row.key}`;
  const isExpanded = useFeedOpen(scope.feed.expansion, expansionKey);
  const summary = useStatusSummary(agents);
  if (agents.length === 0) return null;
  const isGrouped = agents.length > 1;
  const label = gt("{count, plural, one {{count} subagent} other {{count} subagents}}", {
    count: agents.length,
  });
  const summaryStatus = workAgentsSummaryStatus(agents);
  const glyph = summaryStatus ? GROUP_GLYPHS[summaryStatus] : null;

  return (
    <WorkLogBlock>
      {isGrouped ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("{label}, {summary}", { label, summary })}
          accessibilityState={{ expanded: isExpanded }}
          onPress={() => {
            env.onWillToggleRow(row.key);
            scope.feed.expansion.toggle(expansionKey);
          }}
          className="min-h-14 flex-row items-center gap-3 rounded-lg py-2 active:bg-subtle"
        >
          <View className="flex-row items-center">
            {agents.slice(0, 3).map((agent, index) => (
              <View
                key={agent.id}
                accessible={false}
                className="h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-card"
                style={{ marginLeft: index === 0 ? 0 : -7 }}
              >
                <WorkAgentProviderIcon provider={agent.provider} size={15} />
              </View>
            ))}
            {agents.length > 3 ? (
              <View className="-ml-2 h-7 w-7 items-center justify-center rounded-full border border-border bg-card">
                <Text className="text-2xs text-foreground-muted">+{agents.length - 3}</Text>
              </View>
            ) : null}
          </View>
          <View className="min-w-0 flex-1 flex-row items-baseline gap-2">
            <Text numberOfLines={1} className="shrink-0 font-t3-medium text-sm text-foreground">
              {label}
            </Text>
            <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground-muted">
              {summary}
            </Text>
          </View>
          <WorkAgentElapsed agents={agents} />
          {glyph && <GroupStatusGlyph glyph={glyph} compact />}
          <SymbolView
            name={isExpanded ? "chevron.up" : "chevron.down"}
            size={11}
            tintColor={env.iconSubtleColor}
          />
        </Pressable>
      ) : null}
      {!isGrouped || isExpanded ? (
        <View className={cn("mb-1 gap-px rounded-xl border border-border bg-card/30 p-1", !isGrouped && "mt-3")}>
          {agents.map((agent) => {
            const { source } = agent;
            const canOpen = source.kind === "agent" || source.toolId.length > 0;
            return (
              <Pressable
                key={agent.id}
                accessible
                accessibilityRole={canOpen ? "link" : undefined}
                accessibilityHint={
                  source.kind === "agent"
                    ? gt("Opens this agent's thread")
                    : canOpen
                      ? gt("Opens this agent’s transcript")
                      : gt("Provider-managed agent")
                }
                disabled={!canOpen}
                onPress={() => {
                  if (source.kind === "agent") env.onOpenAgentSession(source);
                  else env.onOpenAgentTranscript(source, agent.title);
                }}
                className="rounded-lg px-3 py-3 active:bg-subtle"
              >
                <WorkAgentLine
                  agent={agent}
                  hostName={source.kind === "agent" ? env.agentHostName(source) : null}
                  canOpen={canOpen}
                />
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </WorkLogBlock>
  );
});
