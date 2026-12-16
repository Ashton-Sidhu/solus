import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import {
  sameBackgroundWork,
  sessionBackgroundWork,
  type SessionBackgroundTask,
  type SessionBackgroundWork,
} from "@solus-mobile/features/conversation/lib/background-work";
import { Listeners } from "@solus-mobile/lib/listeners";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SheetHeader } from "../../components/ui/SheetHeader";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useSessionStore } from "./use-session-controller";

export type { SessionBackgroundTask, SessionBackgroundWork };

const KIND_LABELS = {
  subagent: msg("Subagent"),
  command: msg("Command", { $context: "noun, a running shell command" }),
  monitor: msg("Monitor", { $context: "noun, a background watcher task" }),
  background_task: msg("Background task"),
} as const;

const quiet = new Listeners();

export function useSessionBackgroundWork(
  store: ConversationStore | null,
): SessionBackgroundWork | null {
  const m = useMessages();
  const held = useRef<SessionBackgroundWork | null>(null);
  const read = useCallback(() => {
    const next = store ? sessionBackgroundWork(store.controller.model, m) : null;
    if (sameBackgroundWork(held.current, next)) return held.current;
    held.current = next;
    return next;
  }, [store, m]);
  return useSyncExternalStore(store?.meta.subscribe ?? quiet.subscribe, read, read);
}

type BackgroundWorkTarget = { readonly environmentId: string; readonly threadId: string };

export function ThreadBackgroundWorkSheet({ route }: StaticScreenProps<BackgroundWorkTarget>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const work = useSessionBackgroundWork(useSessionStore(route.params));
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt("Background work")} onClose={() => navigation.goBack()} />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="px-5 pb-6"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {work === null ? (
            <Text className="pt-6 text-center text-sm text-foreground-muted">
              <T>Nothing running in the background.</T>
            </Text>
          ) : (
            work.items.map((item) => <BackgroundWorkRow key={item.taskId} item={item} />)
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

function BackgroundWorkRow(props: { readonly item: SessionBackgroundTask }) {
  const { item } = props;
  const gt = useGT();
  const m = useMessages();
  return (
    <View accessible className="flex-row items-center gap-3 border-b border-border py-3.5">
      <SymbolView
        name={
          item.needsUserAction ? "person.crop.circle.badge.exclamationmark" : item.kind === "subagent" ? "person.2" : item.kind === "monitor" ? "clock" : "terminal"
        }
        size={15}
        tintColorClassName={item.needsUserAction ? "accent-adaptive-indigo-600-300" : "accent-foreground-muted"}
        type="monochrome"
      />
      <View className="min-w-0 flex-1">
        <Text className="font-t3-medium text-sm text-foreground">{item.label}</Text>
        <Text className={item.needsUserAction ? "text-xs text-adaptive-indigo-600-300" : "text-xs text-foreground-muted"}>
          {item.needsUserAction ? gt("Waiting on you · {kind}", { kind: m(KIND_LABELS[item.kind]) }) : m(KIND_LABELS[item.kind])}
        </Text>
      </View>
    </View>
  );
}
