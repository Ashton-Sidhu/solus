import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { pullRequestLabelColor } from "@solus-mobile/features/prs/lib/pull-request-list";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import {
  emptySelection,
  isSelected,
  selectionChanges,
  toggleSelection,
} from "@solus-mobile/lib/source-control/selection";
import type { PrLabel } from "@solus/contracts/providers";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { solus } from "../../runtime";
import { PullRequestLabelDot } from "./PullRequestLabelDot";
import { PullRequestSearchSheet } from "./PullRequestSearchSheet";
import { usePullRequestAccess } from "./usePullRequestAccess";
import { usePullRequestDetail } from "./usePullRequestDetail";
import { usePullRequestRef, type PullRequestParams } from "./pullRequestRef";
import { m } from "../../i18n/messages";

export function PullRequestLabelsScreen({ route }: StaticScreenProps<PullRequestParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const ref = usePullRequestRef(route.params);
  const pr = usePullRequestDetail(ref).data?.overview.pullRequest ?? null;
  const { connected, canWrite, permissions } = usePullRequestAccess(ref.hostId, pr);
  const allowed = canWrite && permissions.canManageLabels;
  const readOnlyReason =
    !pr || allowed
      ? null
      : !connected
        ? gt("Reconnect to change labels.")
        : !canWrite
          ? gt("This device isn't allowed to change source control on this environment.")
          : !pr.capabilities.labelManagement
            ? gt("This provider doesn't support changing labels.")
            : gt("Changing labels needs triage access on this repository.");
  const result = useHostQuery(solus.pullRequestChoices.labels, solus.pullRequestChoices.targetKey(ref));
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState(emptySelection<PrLabel>);
  const needle = query.trim().toLowerCase();
  const applied = new Set(pr?.labels.map((label) => label.name) ?? []);
  const candidates = (result.data ?? []).filter((candidate) =>
    candidate.name.toLowerCase().includes(needle),
  );
  useEffect(
    () =>
      navigation.addListener("beforeRemove", () => {
        const current = solus.pullRequests.details.stateOf(solus.pullRequests.detailKey(ref));
        const labels =
          current.kind === "idle" ? null : current.value?.overview.pullRequest.labels ?? null;
        if (!labels) return;
        const names = new Set(labels.map((label) => label.name));
        const { add, remove } = selectionChanges(draft, (name) => names.has(name));
        if (add.length === 0 && remove.length === 0) return;
        for (const label of add) names.add(label.name);
        for (const label of remove) names.delete(label.name);
        void settle(() => solus.pullRequestActions.setLabels(ref, [...names])).then((sent) => {
          if (sent.ok) return;
          Dialog.alert(
            gt("Couldn't change the labels"),
            errorDisplayMessage(sent.error, m) ?? gt("The provider refused the change."),
          );
        });
      }),
    [navigation, draft, ref, gt],
  );
  return (
    <PullRequestSearchSheet
      title={gt("Labels", { $context: "pull request labels sheet title" })}
      placeholder={gt("Search labels")}
      closeAccessibilityLabel={gt("Close labels")}
      clearAccessibilityLabel={gt("Clear label search")}
      query={query}
      onQueryChange={setQuery}
    >
      {({ paddingBottom }) => (
        <LegendList
          renderScrollComponent={NativeScrollView}
          data={candidates}
          keyExtractor={(candidate) => candidate.name}
          extraData={{ draft, allowed, pr, count: candidates.length }}
          estimatedItemSize={72}
          recycleItems
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom }}
          ListHeaderComponent={
            readOnlyReason ? (
              <View className="pb-3">
                <Text className="text-xs text-foreground-muted">{readOnlyReason}</Text>
              </View>
            ) : undefined
          }
          renderItem={({ item, index }) => (
            <SelectionRow
              title={item.name}
              role="checkbox"
              selected={isSelected(draft, item.name, applied.has(item.name))}
              disabled={!allowed}
              isFirst={index === 0}
              isLast={index === candidates.length - 1}
              leading={<PullRequestLabelDot color={pullRequestLabelColor(item.color)} />}
              onPress={() =>
                setDraft((current) =>
                  toggleSelection(current, item.name, item, applied.has(item.name)),
                )
              }
            />
          )}
          ListEmptyComponent={
            result.isPending && !result.data ? (
              <AppActivityIndicator className="my-8" />
            ) : (
              <View>
                <EmptyState
                  title={
                    result.error
                      ? gt("Couldn't load labels")
                      : needle
                        ? gt("No matching labels")
                        : gt("This repository has no labels")
                  }
                  detail={
                    result.error?.message ??
                    (needle
                      ? gt("Try another name.")
                      : gt("Create labels on the provider to use them here."))
                  }
                  variant="plain"
                />
                {result.error ? <Button label={gt("Retry")} onPress={result.refresh} /> : null}
              </View>
            )
          }
        />
      )}
    </PullRequestSearchSheet>
  );
}
