import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { issueRowKey, taskAssignees } from "@solus-mobile/features/issues/lib/issue-list";
import {
  issueAssigneeHeld,
  issueAssigneesAfterPicks,
  issuePicksAfterFailedWrite,
  issuePicksFor,
  issueWriteAfterPicks,
  noIssuePicks,
  pickSingleAssignee,
} from "@solus-mobile/features/issues/lib/issue-selection";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { isSelected, toggleSelection } from "@solus-mobile/lib/source-control/selection";
import { MAX_ASSIGNEE_QUERY_LENGTH } from "@solus/contracts/task-sources";
import { assigneeKey, type IssueAssigneeCandidate } from "@solus/contracts/task-types";
import { msg, useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { solus } from "../../runtime";
import { useDebouncedValue } from "../files/useDebouncedValue";
import { PullRequestAvatar } from "../pull-requests/PullRequestPresentation";
import { IssueCandidatesSheet } from "./IssueCandidatesSheet";
import { issueOf, type IssueParams } from "./issueParams";
import { issueActor, issueCommandError, useIssueAccess } from "./issuePresentation";

function useAssigneeCandidates(
  hostId: string,
  taskId: string | null,
  query: string,
  searchesHost: boolean,
  chosen: readonly IssueAssigneeCandidate[],
) {
  const gt = useGT();
  const found = useHostQuery(
    solus.issueRecords.assignees,
    taskId === null ? null : solus.issueRecords.assignees.key(hostId, { taskId, query: "" }),
  );
  const typed = searchesHost ? query.trim().slice(0, MAX_ASSIGNEE_QUERY_LENGTH) : "";
  const settledQuery = useDebouncedValue(typed, 250);
  const search = useHostQuery(
    solus.issueRecords.assignees,
    taskId === null || !typed || settledQuery !== typed
      ? null
      : solus.issueRecords.assignees.key(hostId, { taskId, query: settledQuery }),
  );
  const needle = query.trim().toLowerCase();
  const candidates = [
    ...new Map(
      [
        ...[...(found.data ?? []), ...chosen].filter((candidate) =>
          candidate.login.toLowerCase().includes(needle),
        ),
        ...(search.data ?? []),
      ].map((person) => [assigneeKey(person), person] as const),
    ).values(),
  ];
  const isSearching = !!typed && (settledQuery !== typed || search.isPending);
  const failure = typed ? search.error : found.data ? null : found.error;
  const loadError = failure
    ? (errorDisplayMessage(failure) ?? gt("Couldn't load people"))
    : null;
  return {
    candidates,
    loadError,
    isPending: isSearching || (!typed && found.isPending && !found.data),
    refresh: typed ? search.refresh : found.refresh,
  };
}

export function IssueAssigneesScreen({ route }: StaticScreenProps<IssueParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { hostId, taskId, target } = issueOf(route.params);
  const view = useHostQuery(
    solus.issueRecords.issue,
    solus.issueRecords.issue.key(hostId, target),
  ).data;
  const task = view?.details.task ?? null;
  const held = useIssueAccess(hostId, view);
  const [query, setQuery] = useState("");
  const picksKey = issueRowKey(hostId, taskId ?? "");
  const [picks, setPicks] = useState(() =>
    task
      ? issuePicksFor(solus.issueRecords.assigneePicks.of(picksKey), task, false)
      : noIssuePicks<IssueAssigneeCandidate>(),
  );
  const own = task ? issuePicksFor(picks, task, true) : noIssuePicks<IssueAssigneeCandidate>();
  const draft = own.draft;
  const allowed = held?.access.assignees === true;
  const assigned = task ? taskAssignees(task) : [];
  const people = useAssigneeCandidates(hostId, taskId, query, task?.providerId === "jira", [
    ...assigned,
    ...[...draft.values()].map((pick) => pick.item),
  ]);
  const isSingle = task !== null && task.providerId !== "github";
  const hasSinglePick = isSingle && [...draft.values()].some((pick) => pick.selected);
  const isHeld = (candidate: IssueAssigneeCandidate) =>
    !hasSinglePick && issueAssigneeHeld(assigned, candidate);
  const sendPicks = useEffectEvent(() => {
    if (!task || taskId === null) return;
    const stored = solus.issueRecords.assigneePicks.of(picksKey);
    const written = stored.basis === task ? stored.written : null;
    const picked = issueAssigneesAfterPicks(assigned, draft);
    const assignees = issueWriteAfterPicks(
      isSingle && picked ? picked.slice(-1) : picked,
      assigned.map(assigneeKey),
      written,
    );
    if (assignees === null) return;
    const sent = { ...own, written: assignees };
    solus.issueRecords.assigneePicks.set(picksKey, sent);
    void settle(() =>
      solus.issueRecords.update(hostId, taskId, { assignees: [...assignees] }),
    ).then((saved) => {
      if (saved.ok) return;
      solus.issueRecords.assigneePicks.set(
        picksKey,
        issuePicksAfterFailedWrite(solus.issueRecords.assigneePicks.of(picksKey), sent),
      );
      Dialog.alert(m(msg("Couldn't change assignees")), issueCommandError(saved.error));
    });
  });
  useEffect(() => navigation.addListener("beforeRemove", () => sendPicks()), [navigation]);
  return (
    <IssueCandidatesSheet
      title={gt("Assignees")}
      noun="people"
      query={query}
      onQueryChange={setQuery}
      candidates={people.candidates.map((candidate) => ({
        key: assigneeKey(candidate),
        title: candidate.login,
        leading: <PullRequestAvatar actor={issueActor(candidate)} size={24} />,
        selected: isSelected(draft, assigneeKey(candidate), isHeld(candidate)),
      }))}
      allowed={allowed}
      notice={
        view && !allowed
          ? (held?.blocked ?? gt("Changing assignees needs triage access on this tracker."))
          : null
      }
      pending={people.isPending}
      loadError={people.loadError}
      onRetry={people.refresh}
      onToggle={(key) => {
        const candidate = people.candidates.find((entry) => assigneeKey(entry) === key);
        if (candidate) {
          setPicks({
            ...own,
            draft: isSingle
              ? pickSingleAssignee(draft, candidate, assigned)
              : toggleSelection(draft, key, candidate, isHeld(candidate)),
          });
        }
      }}
    />
  );
}
