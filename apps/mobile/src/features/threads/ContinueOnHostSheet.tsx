import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { SessionContinuationTarget } from "@solus/contracts/session-continuation";
import { continueTargetRows } from "@solus-mobile/features/conversation/lib/session-continuation";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useEnvironmentQuery } from "../../state/query";
import { continueBlockText } from "./continue-block-text";
import { sessionDetailAtom } from "../../solus/session-detail";
import {
  continuationTargetsQuery,
  useContinueBlock,
} from "../../solus/session-continuation";

type ContinueTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

const OS_SYMBOLS = {
  macos: "laptopcomputer",
  windows: "desktopcomputer",
  linux: "terminal",
} as const satisfies Record<NonNullable<SessionContinuationTarget["os"]>, AppSymbolName>;

/**
 * The hosts a session can continue on (port of T3 `ThreadHandoffSheet`, #44775).
 * Picking one asks the session's host to continue it there and closes the
 * sheet; the notice above the composer shows how it goes. The copy here stays
 * usable: it is not read-only in Solus.
 */
export function ContinueOnHostSheet({ route }: StaticScreenProps<ContinueTarget>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  // The sheet holds the thread's watch, so it knows a continuation that is under way.
  const store = useAtomValue(sessionDetailAtom(environmentId, threadId));
  const block = useContinueBlock(environmentId, threadId);
  const targets = useEnvironmentQuery(
    continuationTargetsQuery({ environmentId, input: threadId }),
  );
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => navigation.goBack();
  const title = gt("Continue on another host");

  const choose = async (target: SessionContinuationTarget) => {
    if (!store) return;
    void Haptics.selectionAsync();
    setStarting(target.hostId);
    setError(null);
    const failure = await store.controller.continueOnHost(target.hostId).then(
      () => null,
      (error: Error) => error.message || gt("Could not continue on that host."),
    );
    setStarting(null);
    if (failure !== null) {
      setError(failure);
      return;
    }
    // Dismissed meanwhile, a plain goBack would pop the screen underneath instead.
    if (navigation.isFocused()) close();
  };

  const rows = continueTargetRows(targets.data ?? [], block, starting);
  const content = (
    <ScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerClassName="px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      <Text className="pb-2 text-sm leading-normal text-foreground-secondary">
        <T>
          The next turn runs on the host you pick. The conversation and the code go with it,
          including changes you have not committed.
        </T>
      </Text>
      {block === null ? null : (
        <Text accessibilityRole="alert" className="pt-2 text-sm text-danger-foreground">
          {continueBlockText(block, gt)}
        </Text>
      )}
      {targets.data === null ? (
        <Text className="pt-4 text-sm text-foreground-muted">
          {targets.error ?? gt("Asking hosts…")}
        </Text>
      ) : rows.length === 0 ? (
        <Text className="pt-4 text-sm text-foreground-muted">
          <T>This host reaches no other host. Add one in Settings.</T>
        </Text>
      ) : (
        rows.map(({ target, disabled }, index) => (
          <ListChoiceRow
            key={target.hostId}
            label={
              starting === target.hostId
                ? gt("Continuing on {host}…", { host: target.label })
                : target.label
            }
            leading={target.os === null ? undefined : (
              <SymbolView
                accessibilityLabel={target.os === "macos" ? "macOS" : target.os === "windows" ? "Windows" : "Linux"}
                name={OS_SYMBOLS[target.os]}
                size={18}
                tintColorClassName="text-foreground-secondary"
                type="monochrome"
              />
            )}
            {...(target.reason === null ? {} : { description: target.reason })}
            selected={false}
            separated={index > 0}
            disabled={disabled || !store}
            onPress={() => void choose(target)}
          />
        ))
      )}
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
