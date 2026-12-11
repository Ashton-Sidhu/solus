import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { SubagentHistoryStore } from "@solus/client-core/subagent-history-store";
import { TranscriptModel } from "@solus-mobile/features/conversation/lib/transcript-model";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useListened } from "@solus-mobile/app/app-context";
import { solus } from "../../runtime";
import { useSessionStore } from "./use-session-controller";
import { ReadOnlyThreadHistory } from "./LinkedThreadSheet";
import { useTranscriptCopyScope } from "./rows/read-only-feed";

type Target = {
  environmentId: string;
  threadId: string;
  toolId: string;
  title: string | null;
};

export function ProviderAgentTranscript({ route }: StaticScreenProps<Target>) {
  const gt = useGT();
  const target = route.params;
  const navigation = useNavigation();
  const store = useSessionStore(target);
  const controller = store?.controller;
  const api = useListened(solus.connections.changes, () => {
    const connection = solus.connections.existing(target.environmentId);
    return connection?.state.readiness === "ready" &&
      solus.connections.may(target.environmentId, "host.use")
      ? connection.api
      : null;
  });
  const scope = useListened(
    solus.connections.changes,
    () => solus.connections.state(target.environmentId)?.sessionGeneration ?? null,
  );
  const source = controller?.historySource;
  const history = useMemo(
    () => api && source && new SubagentHistoryStore(api, { ...source, toolId: target.toolId }),
    [api, scope, target.toolId, source?.sessionId, source?.provider, source?.projectPath],
  );
  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        title={target.title || gt("Agent transcript")}
        onClose={() => navigation.goBack()}
      />
      <ScreenContent>
        {history && store && controller ? (
          <Transcript
            key={JSON.stringify([scope, target.threadId, target.toolId])}
            history={history}
            sessionId={target.threadId}
            environmentId={target.environmentId}
            store={store}
            toolId={target.toolId}
          />
        ) : (
          <EmptyState
            title={gt("Agent transcript unavailable")}
            detail={gt("Connect to the session host to read this transcript.")}
          />
        )}
      </ScreenContent>
    </View>
  );
}

function Transcript({
  history,
  sessionId,
  environmentId,
  store,
  toolId,
}: {
  history: SubagentHistoryStore;
  sessionId: string;
  environmentId: string;
  store: NonNullable<ReturnType<typeof useSessionStore>>;
  toolId: string;
}) {
  const gt = useGT();
  const state = useSyncExternalStore(history.subscribe, history.read);
  const [older, setOlder] = useState(false);
  const subscribe = useCallback((notify: () => void) => {
    const stopOrder = store.order.subscribe(notify);
    const stopItems = store.subscribeFeedItems(() => notify());
    return () => {
      stopOrder();
      stopItems();
    };
  }, [store]);
  const liveChild = useSyncExternalStore(subscribe, () => {
    const row = store.controller.model.agentRows.find((item) => item.kind === "tool" && item.toolId === toolId);
    const item = row && store.item(row.id);
    return item?.kind === "tool" && item.children && !older && !state.page.before ? item : undefined;
  });
  useEffect(() => {
    void history.load();
  }, [history]);
  const historyModel = useMemo(
    () => TranscriptModel.fromHistory(sessionId, state.page),
    [sessionId, state.page],
  );
  const scope = useTranscriptCopyScope(
    environmentId,
    sessionId,
    liveChild?.children ?? historyModel,
    liveChild,
  );
  const load = (earlier: boolean) => {
    setOlder(earlier);
    return history.load(earlier);
  };
  return (
    <>
      <ReadOnlyThreadHistory
        label={gt("host")}
        view={{
          scope,
          ready: !!liveChild || state.phase === "ready" || state.page.messages.length > 0,
          paging: state.phase === "loading",
          hasOlder: !!state.page.before,
          historyFailed: older && state.phase === "error",
          error: older || liveChild ? null : state.error ?? null,
          retry: () => load(older),
          loadEarlier: () => load(true),
        }}
      />
      <Button
        label={gt("Refresh transcript")}
        tone="text"
        disabled={state.phase === "loading"}
        onPress={() => load(false)}
      />
    </>
  );
}
