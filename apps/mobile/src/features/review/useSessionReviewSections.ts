import { useMemo } from "react";
import { useGT } from "gt-react-native";
import { useIsFocused } from "@react-navigation/native";
import { hostPathBaseName } from "@solus/contracts/host-path";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { ConversationController } from "@solus-mobile/features/conversation/conversation-controller";
import {
  reviewDiffReads,
  reviewRepositories,
} from "@solus-mobile/features/review/lib/review-patches";
import {
  reviewSectionsOf,
  selectedReviewSection,
} from "@solus-mobile/features/review/review-sections";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { m } from "../../i18n/messages";
import { solus } from "../../runtime";
import { useSessionFolders } from "../threads/use-session-controller";
import { clearReviewCommentTarget } from "./reviewCommentSelection";
import type { ReviewSectionItem } from "./reviewModel";

function errorText(error: Error | null): string | null {
  return error === null ? null : (errorDisplayMessage(error, m) ?? error.message);
}

export function useSessionReviewSections(controller: ConversationController) {
  const gt = useGT();
  const focused = useIsFocused();
  const review = solus.review;
  const hostId = controller.hostId;
  const sessionId = controller.run.sessionId;
  const cwd = controller.run.workingDirectory;
  const folders = useSessionFolders({ environmentId: hostId, threadId: sessionId });
  const hasRepositories = folders.some((folder) => folder.state === "git");
  const summaryKey =
    focused && hasRepositories ? review.summaries.key(hostId, { sessionId }) : null;
  const summary = useHostQuery(review.summaries, summaryKey);
  const repositories = useMemo(
    () =>
      reviewRepositories({
        workingDirectory: cwd,
        rootName: hostPathBaseName(cwd) || cwd,
        folders,
        summary: summary.data,
      }),
    [cwd, folders, summary.data],
  );
  const turnsKey = useMemo(
    () =>
      focused
        ? review.turns.key(hostId, {
            sessionId,
            repositories: repositories.map((repository) =>
              repository.repositoryPath === undefined
                ? { key: repository.key }
                : { key: repository.key, repositoryPath: repository.repositoryPath },
            ),
          })
        : null,
    [focused, review, hostId, sessionId, repositories],
  );
  const turns = useHostQuery(review.turns, turnsKey);
  const sections = useMemo(
    () => reviewSectionsOf(turns.data ?? [], repositories.length),
    [turns.data, repositories.length],
  );
  const reviewSections = useMemo(
    () =>
      sections.map(
        (section): ReviewSectionItem => ({
          id: section.id,
          kind: section.kind,
          subtitle: section.subtitle,
          title:
            section.kind === "branch-range"
              ? gt("Changes", { $context: "diff section: branch changes" })
              : section.kind === "working-tree"
                ? gt("Uncommitted", { $context: "diff section: working tree" })
                : section.kind === "session"
                  ? gt("Session")
                  : gt("Turn {count}", { count: section.turnNumber ?? 0 }),
        }),
      ),
    [sections, gt],
  );
  const storedSectionId = useListened(review.changes, () =>
    review.selectedSectionId(hostId, sessionId),
  );
  const selected = selectedReviewSection(sections, storedSectionId);
  const selectedSection = reviewSections[sections.indexOf(selected)]!;
  const diffKey = focused
    ? review.diffs.key(hostId, { sessionId, reads: reviewDiffReads(repositories, selected.scope) })
    : null;
  const diff = useHostQuery(review.diffs, diffKey);
  const isLoading = diff.error === null && diff.data === null;
  return {
    reviewSections,
    selectedSection,
    patch: diff.data,
    isSelectedSectionLoading: isLoading,
    isSelectedSectionPending: isLoading || diff.isRefreshing,
    error:
      errorText(diff.error) ??
      (diff.data !== null && diff.data.diff === null
        ? gt("Diff unavailable")
        : errorText(turns.error)),
    selectSection: (sectionId: string) => {
      clearReviewCommentTarget();
      review.selectSection(hostId, sessionId, sectionId);
    },
    refreshSelectedSection: async () => {
      await Promise.all([
        diffKey === null ? null : review.diffs.refresh(diffKey),
        turnsKey === null ? null : review.turns.refresh(turnsKey),
        summaryKey === null ? null : review.summaries.refresh(summaryKey),
      ]);
    },
  };
}
