import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import {
  assigneeFilterOf,
  assigneeOfFilter,
  issueFilterCandidates,
  unofferedIssueFilters,
} from "@solus-mobile/features/issues/lib/issue-list";
import { assigneeKey } from "@solus-mobile/features/issues/lib/issue-selection";
import { useHostQueryStates } from "@solus-mobile/app/use-host-query";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { shownValue } from "@solus-mobile/lib/host-query";
import { MAX_ASSIGNEE_QUERY_LENGTH, supportsAssigneeSearch } from "@solus/contracts/task-sources";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";

import { solus } from "../../runtime";
import { useDebouncedValue } from "../files/useDebouncedValue";
import { PullRequestAvatar } from "../pull-requests/PullRequestPresentation";
import { IssueCandidatesSheet } from "./IssueCandidatesSheet";
import { issueActor, useIssueHosts } from "./issuePresentation";

const MAX_LABEL_FILTERS = 20;

export function IssueFilterSearchScreen({
  route,
}: StaticScreenProps<{ readonly kind: "labels" | "assignee" }>) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const isLabels = route.params.kind === "labels";
  const hosts = useIssueHosts();
  const connected = useMemo(() => hosts.filter((host) => host.isReady), [hosts]);
  const sources = useListened(solus.personal.changes, () => solus.personal.current().issueSources);
  const listKeys = connected.map((host) => solus.issues.list.key(host.id, { sources }));
  const lists = useHostQueryStates(solus.issues.list, listKeys);
  const known = useMemo(
    () =>
      issueFilterCandidates(
        connected.map((host, index) => {
          const list = lists[index];
          return { hostId: host.id, tasks: (list && shownValue(list)?.tasks) ?? [] };
        }),
      ),
    [connected, lists],
  );
  const filters = useListened(solus.issues.changes, solus.issues.filters);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const unoffered = unofferedIssueFilters(filters, known);
  const typed = isLabels ? "" : query.trim().slice(0, MAX_ASSIGNEE_QUERY_LENGTH);
  const sent = useDebouncedValue(typed, 250);
  const searchSources = sources.filter(supportsAssigneeSearch);
  const searchKeys =
    typed && sent === typed
      ? connected.flatMap((host) =>
          searchSources.map((source) =>
            solus.issues.assigneeSearch.key(host.id, { source, query: sent }),
          ),
        )
      : [];
  const searches = useHostQueryStates(solus.issues.assigneeSearch, searchKeys);
  const people = [
    ...new Map(
      [
        ...[
          ...(unoffered.assignee ? [assigneeOfFilter(unoffered.assignee)] : []),
          ...known.assignees,
        ].filter((person) => person.login.toLowerCase().includes(needle)),
        ...searches.flatMap((search) =>
          (shownValue(search) ?? []).filter((person) => person.accountId !== undefined),
        ),
      ].map((person) => [assigneeKey(person), person] as const),
    ).values(),
  ];
  const isSearching =
    !!typed &&
    searchSources.length > 0 &&
    (sent !== typed || searches.some((search) => search.kind === "loading"));
  const failure = [...lists, ...searches].find((read) => read.kind === "failed");
  const error = failure
    ? (errorDisplayMessage(failure.error, messages) ??
      (isLabels ? gt("Couldn't load labels") : gt("Couldn't load people")))
    : null;
  const candidates = isLabels
    ? [...unoffered.labels, ...known.labels]
        .filter((name) => name.toLowerCase().includes(needle))
        .map((name) => ({
          key: name,
          title: name,
          leading: null,
          selected: filters.labels.includes(name),
        }))
    : people.map((person) => ({
        key: assigneeKey(person),
        title: person.login,
        leading: <PullRequestAvatar actor={issueActor(person)} size={24} />,
        selected: filters.assignee?.login === assigneeKey(person),
      }));
  const isLoaded = isLabels ? known.labels.length > 0 : known.assignees.length > 0;
  const isLoading = lists.some((list) => list.kind !== "failed" && shownValue(list) === null);
  return (
    <IssueCandidatesSheet
      title={isLabels ? gt("Filter by label") : gt("Filter by assignee")}
      noun={isLabels ? "labels" : "people"}
      query={query}
      onQueryChange={setQuery}
      candidates={candidates}
      allowed
      notice={candidates.length > 0 ? error : null}
      pending={(isLoading && !isLoaded) || isSearching}
      loadError={error}
      onRetry={() => {
        for (const key of listKeys) void solus.issues.list.refresh(key);
        for (const key of searchKeys) void solus.issues.assigneeSearch.refresh(key);
      }}
      onToggle={(key) => {
        if (isLabels) {
          solus.issues.setFilters({
            ...filters,
            labels: filters.labels.includes(key)
              ? filters.labels.filter((name) => name !== key)
              : [...filters.labels, key].slice(0, MAX_LABEL_FILTERS),
          });
          return;
        }
        const person = people.find((candidate) => assigneeKey(candidate) === key);
        solus.issues.setFilters({
          ...filters,
          assignee: filters.assignee?.login === key || !person ? null : assigneeFilterOf(person),
        });
        navigation.goBack();
      }}
    />
  );
}
