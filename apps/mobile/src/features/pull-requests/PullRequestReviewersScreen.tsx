import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { GITHUB_TERMS } from "@solus-mobile/lib/source-control/github-links";
import {
  changeBatches,
  emptySelection,
  isSelected,
  selectionChanges,
  toggleSelection,
} from "@solus-mobile/lib/source-control/selection";
import type { PrReviewerCandidate, PrReviewerKind } from "@solus/contracts/providers";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { AppBar, type AppBarSearch } from "../../components/ui/AppBar";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { T, useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useContentTopInset, useSearchToolbarInset } from "../../components/ui/useBarInset";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { SymbolView } from "../../components/ui/AppSymbol";
import { solus } from "../../runtime";
import { PullRequestAvatar } from "./PullRequestPresentation";
import { usePullRequestAccess } from "./usePullRequestAccess";
import { usePullRequestDetail } from "./usePullRequestDetail";
import { usePullRequestRef, type PullRequestParams } from "./pullRequestRef";
import { m as resolveMessage } from "../../i18n/messages";

type Reviewer = {
  readonly id: string;
  readonly kind: PrReviewerKind;
  readonly login: string;
  readonly name: string | null;
  readonly avatarUrl: string | null;
};

function reviewer(candidate: PrReviewerCandidate): Reviewer {
  return candidate.kind === "team"
    ? {
        id: candidate.slug,
        kind: "team",
        login: candidate.slug,
        name: candidate.name,
        avatarUrl: candidate.avatarUrl ?? null,
      }
    : {
        id: candidate.login,
        kind: "user",
        login: candidate.login,
        name: null,
        avatarUrl: candidate.avatarUrl ?? null,
      };
}

const term = changeRequestTermKind(GITHUB_TERMS);

export function PullRequestReviewersScreen({ route }: StaticScreenProps<PullRequestParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const contentTopInset = useContentTopInset();
  const listRef = useRef<LegendListRef>(null);
  const ref = usePullRequestRef(route.params);
  const detail = usePullRequestDetail(ref);
  const pr = detail.data?.overview.pullRequest ?? null;
  const { canWrite, permissions } = usePullRequestAccess(ref.hostId, pr);
  const allowed = canWrite && permissions.canRequestReviewers;
  const listCandidates = pr?.capabilities.reviewerCandidates === true;
  const result = useHostQuery(
    solus.pullRequestChoices.reviewers,
    listCandidates ? solus.pullRequestChoices.targetKey(ref) : null,
  );
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState(emptySelection<Reviewer>);
  const requested = new Set(pr?.requestedReviewers?.map((person) => person.login) ?? []);
  const needle = query.trim().toLowerCase();
  const candidates = (result.data ?? [])
    .map(reviewer)
    .filter(
      (candidate) =>
        needle.length === 0 ||
        candidate.login.toLowerCase().includes(needle) ||
        (candidate.name ?? "").toLowerCase().includes(needle),
    )
    .sort(
      (a, b) =>
        Number(requested.has(b.id)) - Number(requested.has(a.id)) || a.login.localeCompare(b.login),
    );
  const queryError = result.error?.message ?? null;
  const search = (next: string) => {
    setQuery(next);
    listRef.current?.scrollToOffset({
      offset: -contentTopInset,
      animated: false,
    });
  };
  const update = async (id: string, isRequested: boolean) => {
    if (!allowed || inFlight.current) return;
    inFlight.current = true;
    setPending(`user:${id}`);
    setError(null);
    const sent = await settle(() =>
      isRequested
        ? solus.pullRequestActions.removeReviewer(ref, id, "user")
        : solus.pullRequestActions.requestReviewers(ref, [id]),
    );
    inFlight.current = false;
    setPending(null);
    if (!sent.ok) {
      setError(
        errorDisplayMessage(sent.error, resolveMessage) ??
          gt("Couldn't update this review request. Try again."),
      );
      return;
    }
    search("");
  };
  useEffect(
    () =>
      navigation.addListener("beforeRemove", () => {
        const shown = new Set(pr?.requestedReviewers?.map((person) => person.login) ?? []);
        const { add, remove } = selectionChanges(draft, (_key, person) => shown.has(person.id));
        const alert = (requesting: boolean, people: readonly Reviewer[], cause: unknown) => {
          const logins = people.map((person) => person.login).join(", ");
          Dialog.alert(
            requesting
              ? gt("Couldn't request a review from {logins}", { logins })
              : gt("Couldn't remove the review request from {logins}", { logins }),
            errorDisplayMessage(cause, resolveMessage) ?? gt("The provider refused the change."),
          );
        };
        const send = async () => {
          for (const person of remove) {
            const sent = await settle(() =>
              solus.pullRequestActions.removeReviewer(ref, person.id, person.kind),
            );
            if (!sent.ok) alert(false, [person], sent.error);
          }
          const teams = add.filter((person) => person.kind === "team");
          if (teams.length > 0)
            alert(true, teams, new Error("This host can request reviews from individual users."));
          for (const batch of changeBatches(add.filter((person) => person.kind === "user"))) {
            const sent = await settle(() =>
              solus.pullRequestActions.requestReviewers(
                ref,
                batch.map((person) => person.id),
              ),
            );
            if (!sent.ok) alert(true, batch, sent.error);
          }
        };
        void send();
      }),
    [navigation, draft, pr, ref, gt],
  );
  const reviewerSearch: AppBarSearch | undefined = listCandidates
    ? {
        mode: "inline",
        compactToolbar: true,
        value: query,
        onChangeText: search,
        placeholder: gt("Search reviewers"),
      }
    : undefined;
  const searchToolbarInset = useSearchToolbarInset(reviewerSearch);
  return (
    <View className="flex-1 bg-sheet">
      <AppBar
        title={gt("Request review")}
        subtitle={`#${route.params.number} · ${route.params.repository}`}
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt("Close request review")}
        search={reviewerSearch}
      />
      {listCandidates ? (
        <LegendList
          ref={listRef}
          data={candidates}
          keyExtractor={(candidate) => `${candidate.kind}:${candidate.id}`}
          extraData={{ allowed, draft, pr }}
          estimatedItemSize={64}
          recycleItems
          renderScrollComponent={NativeScrollView}
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 24 + searchToolbarInset }}
          ListHeaderComponent={
            <View className="gap-3 px-4 py-4">
              <Text className="text-xs text-foreground-muted">
                <T>
                  Tap someone to request a review. Tap a requested reviewer to remove the request.
                  Changes are sent when you close this sheet.
                </T>
              </Text>
              {!allowed ? (
                <Text className="text-xs text-foreground-muted">
                  {gt(
                    "Requesting reviews requires write access and an open {term, select, mr {merge request} cr {change request} other {pull request}}.",
                    { term },
                  )}
                </Text>
              ) : null}
            </View>
          }
          renderItem={({ item }) => {
            const id = `${item.kind}:${item.id}`;
            const isRequested = isSelected(draft, id, requested.has(item.id));
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  item.kind === "team"
                    ? isRequested
                      ? gt("Remove review request from {login} team", { login: item.login })
                      : gt("Request review from {login} team", { login: item.login })
                    : isRequested
                      ? gt("Remove review request from {login}", { login: item.login })
                      : gt("Request review from {login}", { login: item.login })
                }
                accessibilityState={{ disabled: !allowed }}
                disabled={!allowed}
                onPress={() =>
                  setDraft((current) => toggleSelection(current, id, item, requested.has(item.id)))
                }
                className="min-h-16 flex-row items-center gap-3 border-b border-border-subtle px-4 py-3 active:opacity-70"
              >
                <PullRequestAvatar actor={item} size={32} />
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text className="text-sm font-t3-medium" numberOfLines={1}>
                    {item.name || item.login}
                  </Text>
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {item.login}
                    {item.kind === "team" ? ` · ${gt("Team", { $context: "reviewer kind" })}` : ""}
                  </Text>
                </View>
                {isRequested ? (
                  <View className="flex-row items-center gap-1.5">
                    <Text className="text-xs text-foreground-muted">
                      <T context="reviewer state">Requested</T>
                    </Text>
                    <SymbolView name="checkmark" size={14} tintColorClassName="accent-icon" />
                  </View>
                ) : (
                  <SymbolView name="plus" size={16} tintColorClassName="accent-icon-muted" />
                )}
              </Pressable>
            );
          }}
          ListEmptyComponent={
            result.isPending && !result.data ? (
              <AppActivityIndicator className="my-8" />
            ) : (
              <View className="px-4 py-6">
                <EmptyState
                  title={
                    queryError
                      ? gt("Couldn't load reviewers")
                      : query.trim()
                        ? gt("No matching reviewers")
                        : gt("No reviewers available")
                  }
                  detail={
                    queryError ?? gt("Search people and teams with access to this repository.")
                  }
                  variant="plain"
                />
                {queryError ? <Button label={gt("Retry")} onPress={result.refresh} /> : null}
              </View>
            )
          }
        />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, gap: 16 }}
        >
          {!pr ? (
            detail.isPending ? (
              <AppActivityIndicator />
            ) : (
              <Text className="text-danger-foreground">
                {detail.error?.message ??
                  gt(
                    "Couldn't load this {term, select, mr {merge request} cr {change request} other {pull request}}.",
                    { term },
                  )}
              </Text>
            )
          ) : (
            <>
              <Text className="text-sm text-foreground-muted">
                <T>This provider accepts a reviewer ID but cannot list candidates.</T>
              </Text>
              <TextInput
                accessibilityLabel={gt("Reviewer ID")}
                placeholder={gt("Reviewer login or ID")}
                placeholderTextColorClassName="accent-foreground-muted"
                value={query}
                onChangeText={search}
                autoCapitalize="none"
                autoCorrect={false}
                className="min-h-12 rounded-xl bg-grouped-card px-3 text-base"
              />
              <Button
                label={gt("Request review")}
                fullWidth
                disabled={!allowed || !query.trim() || pending !== null}
                onPress={() => void update(query.trim(), false)}
              />
              <Button
                label={gt("Remove review request")}
                fullWidth
                tone="text"
                disabled={!allowed || !query.trim() || pending !== null}
                onPress={() => void update(query.trim(), true)}
              />
              {error ? (
                <Text selectable className="text-danger-foreground">
                  {error}
                </Text>
              ) : null}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}
