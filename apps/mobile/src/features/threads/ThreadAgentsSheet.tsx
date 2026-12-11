import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import { Listeners } from "@solus-mobile/lib/listeners";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { memo, useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { solus } from "../../runtime";
import { useSessionStore } from "./use-session-controller";
import { isWorkAgentActive, workAgentOf } from "./rows/work-agent";
import { WorkAgentLine } from "./rows/work-agent-line";
import { SubagentStopButton } from "./SubagentStopButton";
import {
  sameTurnAgents,
  sessionAgentsSegment,
  sessionTurnAgents,
  type SessionAgentsSegment,
  type SessionTurnAgents,
} from "./threadAgentsPresentation";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useOpenLinkedThreadRead } from "./useOpenLinkedThread";

type AgentsTarget = { readonly environmentId: string; readonly threadId: string };

const quiet = new Listeners();
const NO_AGENTS: readonly string[] = [];
const selectProvider = (meta: ConversationMeta) => meta.run.provider;

export function useSessionAgentsSegment(
  store: ConversationStore | null,
): SessionAgentsSegment | null {
  const m = useMessages();
  const held = useRef<SessionAgentsSegment | null>(null);
  const read = useCallback(() => {
    const next = store ? sessionAgentsSegment(sessionTurnAgents(store.controller.model), m) : null;
    const last = held.current;
    if (
      last === next ||
      (last !== null &&
        next !== null &&
        last.label === next.label &&
        last.accessibilityLabel === next.accessibilityLabel)
    )
      return last;
    held.current = next;
    return next;
  }, [store, m]);
  return useSyncExternalStore(store?.meta.subscribe ?? quiet.subscribe, read, read);
}

function useSessionTurnAgentIds(store: ConversationStore | null): readonly string[] {
  const held = useRef<SessionTurnAgents | null>(null);
  const read = useCallback(() => {
    const next = store ? sessionTurnAgents(store.controller.model) : null;
    if (!sameTurnAgents(held.current, next)) held.current = next;
    return held.current?.agentIds ?? NO_AGENTS;
  }, [store]);
  return useSyncExternalStore(store?.meta.subscribe ?? quiet.subscribe, read, read);
}

function agentChildHost(hostId: string, sessionId: string, serverId: string | undefined): string {
  const head = solus.cloudSessions.headFor(sessionId);
  return head?.lastRunServerId ?? head?.lastRunHostId ?? serverId ?? hostId;
}

export function ThreadAgentsSheet({ route }: StaticScreenProps<AgentsTarget>) {
  const target = route.params;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const store = useSessionStore(target);
  const agentIds = useSessionTurnAgentIds(store);

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt("Agents")} onClose={() => navigation.goBack()} />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="px-5 pb-6"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {store === null || agentIds.length === 0 ? (
            <Text className="pt-6 text-center text-sm text-foreground-muted">
              <T>No agents in this turn.</T>
            </Text>
          ) : (
            agentIds.map((id) => (
              <View key={id} className="border-b border-border">
                <AgentRow store={store} id={id} target={target} />
              </View>
            ))
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

const AgentRow = memo(function AgentRow(props: {
  readonly store: ConversationStore;
  readonly id: string;
  readonly target: AgentsTarget;
}) {
  const { store, target } = props;
  const hostId = target.environmentId;
  const gt = useGT();
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const openLinkedRead = useOpenLinkedThreadRead();
  const item = useTranscriptItem(store, props.id);
  const provider = useConversationMeta(store, selectProvider);
  const agent = useMemo(
    () =>
      item?.kind === "agent" || (item?.kind === "tool" && item.subagent)
        ? workAgentOf(item, provider)
        : null,
    [item, provider],
  );
  if (agent === null) return null;
  const { source } = agent;
  const childHost =
    source.kind === "agent" ? agentChildHost(hostId, source.sessionId, source.serverId) : hostId;
  const hostName = childHost === hostId ? null : (solus.connections.nameOf(childHost) ?? childHost);
  const canOpen = source.kind === "agent" || source.toolId.length > 0;
  const isLinked =
    childHost !== hostId && solus.connections.readiness(childHost).readiness !== "ready";

  const open = () => {
    void Haptics.selectionAsync();
    if (source.kind !== "agent") {
      navigation.navigate("ProviderAgentTranscript", {
        environmentId: hostId,
        threadId: target.threadId,
        toolId: source.toolId,
        title: agent.title,
      });
      return;
    }
    const child = { environmentId: childHost, threadId: source.sessionId };
    if (isLinked) {
      openLinkedRead(
        child,
        { viaEnvironmentId: hostId, label: hostName ?? childHost },
        agent.title,
        { source: target, replace: true },
      );
      return;
    }
    if (openInspector(target, { type: "thread", ...child })) return;
    navigation.dispatch(StackActions.replace("Thread", child));
  };

  return (
    <View className="flex-row items-center">
      <Pressable
        accessibilityRole={canOpen ? "link" : undefined}
        accessibilityHint={
          source.kind !== "agent"
            ? canOpen
              ? gt("Opens this agent’s transcript")
              : gt("Provider-managed agent. Its work appears in the transcript.")
            : isLinked
              ? gt("Opens a read-only view of this agent's thread on {label}", {
                  label: hostName ?? childHost,
                })
              : gt("Opens this agent's thread")
        }
        disabled={!canOpen}
        onPress={open}
        className="min-w-0 flex-1 py-3.5 active:opacity-70"
      >
        <WorkAgentLine agent={agent} hostName={hostName} canOpen={canOpen} />
      </Pressable>
      {source.kind === "agent" && childHost === hostId && isWorkAgentActive(agent.status) ? (
        <SubagentStopButton hostId={hostId} sessionId={source.sessionId} label={agent.title} />
      ) : null}
    </View>
  );
});
