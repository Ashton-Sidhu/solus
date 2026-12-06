import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { continueTargetRows } from "@solus-mobile/features/conversation/lib/session-continuation";
import { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { sessionDetailAtom } from "../../solus/session-detail";
import { continuationTargetsQuery, useContinueBlock } from "../../solus/session-continuation";
import { useEnvironmentQuery } from "../../state/query";
import { continueBlockText, stayingChangedFilesText } from "./continue-block-text";

type ContinueOnHostTarget = { readonly environmentId: string; readonly threadId: string };

export function ContinueOnHostSheet({ route }: StaticScreenProps<ContinueOnHostTarget>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const store = useAtomValue(sessionDetailAtom(environmentId, threadId));
  const block = useContinueBlock(environmentId, threadId);
  const targets = useEnvironmentQuery(
    continuationTargetsQuery({ environmentId: EnvironmentId.make(environmentId), input: threadId }),
  );
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => navigation.goBack();
  const title = gt("Continue on another host");

  const choose = async (hostId: string) => {
    if (!store) return;
    void Haptics.selectionAsync();
    setStarting(hostId);
    setError(null);
    const failure = await store.controller.continueOnHost(hostId).then(
      () => null,
      (cause: Error) => cause.message || gt("Could not continue on that host."),
    );
    setStarting(null);
    if (failure === null) {
      if (navigation.isFocused()) close();
      return;
    }
    setError(failure);
  };

  const rows = continueTargetRows(targets.data?.targets ?? [], block, starting);
  const stayingNote = stayingChangedFilesText(targets.data?.stayingChangedFiles ?? 0, gt);
  const content = (
    <ScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerClassName="px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      <Text className="pb-2 text-sm leading-normal text-foreground-secondary">
        {gt(
          "The session takes its conversation and its code there, uncommitted changes included. Its next turn runs on that host.",
        )}
      </Text>
      {block === null ? null : (
        <Text
          accessibilityRole="alert"
          className={
            block.kind === "unsent"
              ? "pt-2 text-sm text-danger-foreground"
              : "pt-2 text-sm text-foreground-muted"
          }
        >
          {continueBlockText(block, gt)}
        </Text>
      )}
      {targets.data === null ? (
        <Text className="pt-4 text-sm text-foreground-muted">
          {targets.error ?? gt("Loading hosts…")}
        </Text>
      ) : rows.length === 0 ? (
        <Text className="pt-4 text-sm text-foreground-muted">
          {gt("No other host can take this session.")}
        </Text>
      ) : (
        rows.map(({ target, disabled }) => (
          <Pressable
            key={target.hostId}
            accessibilityRole="button"
            accessibilityState={{ disabled: disabled || !store, busy: starting === target.hostId }}
            disabled={disabled || !store}
            onPress={() => void choose(target.hostId)}
            className="border-b border-border py-3.5 active:opacity-70 disabled:opacity-50"
          >
            <Text className="text-base font-t3-bold text-foreground">
              {starting === target.hostId
                ? gt("Continuing on {host}…", { host: target.label })
                : target.label}
            </Text>
            {target.reason === null ? null : (
              <Text className="text-xs text-foreground-muted">{target.reason}</Text>
            )}
          </Pressable>
        ))
      )}
      {targets.data !== null && stayingNote ? (
        <Text className="pt-3 text-sm text-foreground-muted">{stayingNote}</Text>
      ) : null}
      {error === null ? null : (
        <Text accessibilityRole="alert" className="pt-3 text-sm text-danger-foreground">
          {error}
        </Text>
      )}
    </ScrollView>
  );

  if (Platform.OS === "ios") {
    return (
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader presentation="native" title={title} onClose={close} />
        {content}
      </View>
    );
  }

  return (
    <View collapsable={false} className="flex-1 bg-header">
      <NativeStackScreenOptions options={{ sheetCornerRadius: 28 }} />
      <AppBar sheet title={title} hideBottomBorder onBack={close} />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}
