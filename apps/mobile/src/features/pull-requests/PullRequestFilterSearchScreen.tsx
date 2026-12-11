import { useListened } from "@solus-mobile/app/app-context";
import { pullRequestLabelColors } from "@solus-mobile/features/prs/lib/pull-request-list";
import { settle } from "@solus-mobile/lib/settle";
import type { PrFilterChoice } from "@solus/contracts/providers";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../components/ui/EmptyState";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { solus } from "../../runtime";
import { useDebouncedValue } from "../files/useDebouncedValue";
import { pullRequestFilterChoices, toggledPullRequestLabels } from "./pullRequestList";
import { PullRequestLabelDot } from "./PullRequestLabelDot";
import { PullRequestSearchSheet } from "./PullRequestSearchSheet";

export type PullRequestFilterSearchParams = {
  readonly kind: "labels" | "authors";
  readonly folders: readonly { readonly hostId: string; readonly projectPath: string }[];
  readonly suggestions: readonly string[];
  readonly labelColors?: Readonly<Record<string, string>>;
};

type HostedChoices = {
  readonly key: string;
  readonly choices: readonly PrFilterChoice[];
  readonly failed: boolean;
};

export function PullRequestFilterSearchScreen({
  route,
}: StaticScreenProps<PullRequestFilterSearchParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const { kind, folders, suggestions, labelColors } = route.params;
  const settings = solus.pullRequestListSettings;
  const preferences = useListened(settings.changes, settings.current);
  const [query, setQuery] = useState("");
  const typed = query.trim().slice(0, 100);
  const sent = useDebouncedValue(typed, 250);
  const settled = sent === typed;
  const [hosted, setHosted] = useState<HostedChoices | null>(null);
  useEffect(() => {
    let current = true;
    void settle(() =>
      solus.pullRequestActions.filterOptions(folders, kind === "labels" ? "label" : "author", sent),
    ).then((result) => {
      if (current)
        setHosted({ key: sent, choices: result.ok ? result.value : [], failed: !result.ok });
    });
    return () => {
      current = false;
    };
  }, [folders, kind, sent]);
  const answered = hosted?.key === sent ? hosted : null;
  const selectedLabels = preferences.filters.labels?.flat() ?? [];
  const author = preferences.filters.author;
  const selected = kind === "labels" ? selectedLabels : author ? [author] : [];
  const rows = pullRequestFilterChoices({
    selected,
    suggestions,
    hosted: settled && answered ? answered.choices.map((choice) => choice.value) : [],
    query,
  });
  const hostedColors = pullRequestLabelColors(
    (hosted?.choices ?? []).map((choice) => ({ name: choice.value, color: choice.color })),
  );
  const colors = { ...hostedColors, ...labelColors };
  const isSelected = (value: string) =>
    selected.some((held) => held.toLowerCase() === value.toLowerCase());
  const choose = (value: string) => {
    if (kind === "authors") {
      const { author: _author, ...rest } = preferences.filters;
      settings.set({
        ...preferences,
        filters: isSelected(value) ? rest : { ...rest, author: value },
      });
      navigation.goBack();
      return;
    }
    const labels = toggledPullRequestLabels(selectedLabels, value);
    const { labels: _labels, ...rest } = preferences.filters;
    settings.set({
      ...preferences,
      filters: labels.length ? { ...rest, labels: labels.map((label) => [label]) } : rest,
    });
  };
  const placeholder = kind === "labels" ? gt("Search labels") : gt("Search authors");
  return (
    <PullRequestSearchSheet
      title={kind === "labels" ? gt("Filter by label") : gt("Filter by author")}
      placeholder={placeholder}
      closeAccessibilityLabel={
        kind === "labels" ? gt("Close label filter") : gt("Close author filter")
      }
      clearAccessibilityLabel={
        kind === "labels" ? gt("Clear label search") : gt("Clear author search")
      }
      query={query}
      onQueryChange={setQuery}
    >
      {({ paddingBottom }) => (
        <LegendList
          renderScrollComponent={NativeScrollView}
          data={rows}
          keyExtractor={(value) => value.toLowerCase()}
          extraData={{ selected, colors, count: rows.length }}
          estimatedItemSize={56}
          recycleItems
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom }}
          renderItem={({ item, index }) => (
            <SelectionRow
              title={item}
              role={kind === "labels" ? "checkbox" : "radio"}
              selected={isSelected(item)}
              isFirst={index === 0}
              isLast={index === rows.length - 1}
              leading={
                kind === "labels" ? (
                  <PullRequestLabelDot
                    color={
                      Object.hasOwn(colors, item.toLowerCase())
                        ? (colors[item.toLowerCase()] ?? null)
                        : null
                    }
                  />
                ) : undefined
              }
              onPress={() => choose(item)}
            />
          )}
          ListEmptyComponent={
            !answered || !settled ? (
              <AppActivityIndicator className="my-8" />
            ) : (
              <EmptyState
                title={
                  answered.failed
                    ? gt("Couldn't search the host")
                    : kind === "labels"
                      ? gt("No matching labels")
                      : gt("No matching authors")
                }
                detail={
                  answered.failed
                    ? gt("The host didn't answer. Try again in a moment.")
                    : kind === "labels"
                      ? gt("Search the labels of the repositories this list covers.")
                      : gt("Search people by name or handle on the repositories' hosts.")
                }
                variant="plain"
              />
            )
          }
        />
      )}
    </PullRequestSearchSheet>
  );
}
