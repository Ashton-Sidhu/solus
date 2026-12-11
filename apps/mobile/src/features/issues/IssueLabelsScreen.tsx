import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { issueRowKey } from "@solus-mobile/features/issues/lib/issue-list";
import {
  issueLabelsAfterPicks,
  issuePicksAfterFailedWrite,
  issuePicksFor,
  issueWriteAfterPicks,
  noIssuePicks,
} from "@solus-mobile/features/issues/lib/issue-selection";
import { relatedIssueLabels } from "@solus-mobile/features/issues/lib/issue-view";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { isSelected, toggleSelection } from "@solus-mobile/lib/source-control/selection";
import type { PrFilterChoice } from "@solus/contracts/providers";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { solus } from "../../runtime";
import { useDebouncedValue } from "../files/useDebouncedValue";
import { PullRequestLabelDot } from "../pull-requests/PullRequestLabelDot";
import { pullRequestLabelColor } from "../pull-requests/pullRequestList";
import { IssueCandidatesSheet } from "./IssueCandidatesSheet";
import { issueOf, type IssueParams } from "./issueParams";
import { issueCommandError, useIssueAccess, useIssueFolderPath } from "./issuePresentation";

const LABEL_PAGE_SIZE = 50;

export function IssueLabelsScreen({ route }: StaticScreenProps<IssueParams>) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { hostId, taskId, target } = issueOf(route.params);
  const view = useHostQuery(
    solus.issueRecords.issue,
    solus.issueRecords.issue.key(hostId, target),
  ).data;
  const task = view?.details.task ?? null;
  const held = useIssueAccess(hostId, view);
  const [query, setQuery] = useState("");
  const needle = useDebouncedValue(query.trim(), 200);
  const folderPath = useIssueFolderPath(hostId, task);
  const found = useHostQuery(
    solus.issueRecords.labels,
    folderPath === null
      ? null
      : solus.issueRecords.labels.key(hostId, { projectPath: folderPath, query: needle }),
  );
  const picksKey = issueRowKey(hostId, taskId ?? "");
  const [picks, setPicks] = useState(() =>
    task
      ? issuePicksFor(solus.issueRecords.labelPicks.of(picksKey), task, false)
      : noIssuePicks<string>(),
  );
  const own = task ? issuePicksFor(picks, task, true) : noIssuePicks<string>();
  const draft = own.draft;
  const allowed = held?.access.labels === true;
  const filter = query.trim().toLowerCase();
  const labels = new Map<string, PrFilterChoice>(
    (found.data ?? []).map((label) => [label.value, label]),
  );
  const listed =
    task && folderPath === null
      ? relatedIssueLabels(
          solus.issues.list.shownOf(hostId).map((shown) => shown.value.tasks),
          task,
        )
      : (task?.labels ?? []);
  for (const value of listed) {
    if (!labels.has(value)) labels.set(value, { value });
  }
  const candidates = [...labels.values()].filter((label) =>
    label.value.toLowerCase().includes(filter),
  );
  const loadError = found.error
    ? (errorDisplayMessage(found.error, messages) ?? gt("Couldn't load labels"))
    : null;
  const sendPicks = useEffectEvent(() => {
    if (!task || taskId === null) return;
    const stored = solus.issueRecords.labelPicks.of(picksKey);
    const written = stored.basis === task ? stored.written : null;
    const labels = issueWriteAfterPicks(
      issueLabelsAfterPicks(task.labels, draft),
      task.labels,
      written,
    );
    if (labels === null) return;
    const sent = { ...own, written: labels };
    solus.issueRecords.labelPicks.set(picksKey, sent);
    void settle(() => solus.issueRecords.update(hostId, taskId, { labels: [...labels] })).then(
      (saved) => {
        if (saved.ok) return;
        solus.issueRecords.labelPicks.set(
          picksKey,
          issuePicksAfterFailedWrite(solus.issueRecords.labelPicks.of(picksKey), sent),
        );
        Dialog.alert(m(msg("Couldn't change labels")), issueCommandError(saved.error));
      },
    );
  });
  useEffect(() => navigation.addListener("beforeRemove", () => sendPicks()), [navigation]);
  return (
    <IssueCandidatesSheet
      title={gt("Labels")}
      noun="labels"
      query={query}
      onQueryChange={setQuery}
      candidates={candidates.map((label) => ({
        key: label.value,
        title: label.value,
        leading: <PullRequestLabelDot color={pullRequestLabelColor(label.color ?? null)} />,
        selected: isSelected(draft, label.value, task?.labels.includes(label.value) === true),
      }))}
      allowed={allowed}
      notice={
        view && !allowed
          ? (held?.blocked ?? gt("Changing labels needs triage access on this tracker."))
          : null
      }
      pending={found.isPending && !found.data}
      loadError={found.data ? null : loadError}
      onRetry={found.refresh}
      truncated={found.data?.length === LABEL_PAGE_SIZE}
      onToggle={(name) => {
        if (labels.has(name)) {
          setPicks({
            ...own,
            draft: toggleSelection(draft, name, name, task?.labels.includes(name) === true),
          });
        }
      }}
    />
  );
}
