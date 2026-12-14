import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { LegendList } from "@legendapp/list/react-native";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { sessionPullRequestContext } from "../../lib/pullRequestNavigation";
import { solus } from "../../runtime";
import {
  LinkedPullRequestRow,
  isOpenPullRequestLink,
  linkedPullRequestKey,
  useLinkedPullRequestLines,
} from "./LinkedPullRequestList";
import { SessionPrPicker } from "./SessionPrPicker";
import { useLinkedPullRequestActions } from "./useLinkedPullRequestActions";

export function ThreadPullRequestsSheet(
  { route }: StaticScreenProps<{ readonly environmentId: string; readonly threadId: string }>,
) {
  const navigation = useNavigation();
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { environmentId, threadId } = route.params;
  const row = useSessionRow(solus.sessionList, threadKey(environmentId, threadId));
  const context = useMemo(() => (row ? sessionPullRequestContext(row) : undefined), [row]);
  const lines = useLinkedPullRequestLines(environmentId, threadId);
  const openCount = useMemo(() => lines.filter(isOpenPullRequestLink).length, [lines]);
  const openPullRequest = useOpenPullRequest({
    replace: true,
    context,
  });
  const actions = useLinkedPullRequestActions({ hostId: environmentId, sessionId: threadId });
  const rowInputs = { lines, actions };
  const [isLinking, setIsLinking] = useState(false);

  if (isLinking && row && actions.canLink) {
    return <SessionPrPicker row={row} onClose={() => setIsLinking(false)} />;
  }

  const content = (
    <View className="flex-1 bg-screen">
      <LegendList
        data={lines}
        keyExtractor={linkedPullRequestKey}
        extraData={rowInputs}
        renderItem={({ item, index }) => (
          <LinkedPullRequestRow
            link={item}
            separator={index < lines.length - 1}
            openPullRequest={openPullRequest}
            actions={actions}
          />
        )}
        estimatedItemSize={88}
        recycleItems
        alwaysBounceVertical
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
          paddingHorizontal: 8,
        }}
        ListHeaderComponent={
          lines.length > 0 ? (
            <Text className="px-4 pt-2 pb-1 text-xs text-foreground-muted">
              {gt("{open} open · {linked} linked", { open: openCount, linked: lines.length })}
            </Text>
          ) : null
        }
        ListEmptyComponent={
          <Text className="pt-6 text-center text-sm text-foreground-muted">
            {gt("No linked pull requests.")}
          </Text>
        }
      />
    </View>
  );

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader
        title={gt("Linked pull requests")}
        onClose={() => navigation.goBack()}
        actions={
          actions.canLink
            ? [
                {
                  accessibilityLabel: gt("Link pull request"),
                  icon: "plus",
                  onPress: () => setIsLinking(true),
                },
              ]
            : undefined
        }
      />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}
