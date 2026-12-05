import { useCallback, useMemo } from "react";
import { useGT } from "gt-react-native";
import type { HostApi } from "@solus/client-core/host-api";
import { hostPathBaseName } from "@solus/contracts/host-path";
import type { ConversationController } from "@solus-mobile/features/conversation/conversation-controller";
import { useHostSettingsRead } from "./use-host-settings-read";
import { useSessionFolders } from "./use-session-controller";
import {
  combinedReviewPatch,
  joinTurnsByTrace,
  REVIEW_ROOT_REPOSITORY,
  reviewDiffReads,
  reviewRepositories,
  type ReviewSectionScope,
} from "./session-repositories";
import {
  getReviewSectionIdForCheckpoint,
  resolveReviewSelectedSectionId,
  type ReviewSectionItem,
} from "../features/review/reviewModel";
import {
  setReviewSelectedSectionId,
  type ReviewCacheForThread,
} from "../features/review/reviewState";

type CheckoutSection = ReviewSectionItem & { scope: ReviewSectionScope };

export function useCheckoutReviewSections(
  controller: ConversationController,
  cache: ReviewCacheForThread,
) {
  const gt = useGT();
  const cwd = controller.run.workingDirectory;
  const sessionId = controller.run.sessionId;
  const folders = useSessionFolders({ environmentId: controller.hostId, threadId: sessionId });
  const hasRepositories = folders.some((folder) => folder.state === "git");
  const summary = useHostSettingsRead(
    controller.hostId,
    useCallback(
      async (api: HostApi) =>
        hasRepositories
          ? ((await api.sessionTree(sessionId)).nodes[0]?.digest?.changes ?? null)
          : null,
      [hasRepositories, sessionId],
    ),
  );
  const changes = summary.data ?? null;
  const repositories = useMemo(
    () =>
      reviewRepositories({
        workingDirectory: cwd,
        rootName: hostPathBaseName(cwd) || cwd,
        folders,
        summary: changes,
      }),
    [cwd, folders, changes],
  );
  const snapshots = useHostSettingsRead(
    controller.hostId,
    useCallback(
      async (api: HostApi) => {
        const context = controller.context();
        if (repositories.length === 0) {
          return [{ key: REVIEW_ROOT_REPOSITORY, snapshots: await api.listTurnSnapshots(context) }];
        }
        return Promise.all(
          repositories.map(async (repository) => ({
            key: repository.key,
            snapshots: await api
              .listTurnSnapshots(context, repository.repositoryPath)
              .catch(() => []),
          })),
        );
      },
      [controller, cwd, repositories],
    ),
    "session.turnSnapshotsChanged",
  );
  const sections = useMemo((): CheckoutSection[] => {
    const turns = joinTurnsByTrace(snapshots.data ?? []);
    return [
      {
        id: "git:branch-range",
        kind: "branch-range",
        title: gt("Changes", { $context: "diff section: branch changes" }),
        subtitle: null,
        scope: { kind: "branch" },
        diff: null,
        isLoading: false,
      },
      {
        id: "git:working-tree",
        kind: "working-tree",
        title: gt("Uncommitted", { $context: "diff section: working tree" }),
        subtitle: null,
        scope: { kind: "working-tree" },
        diff: null,
        isLoading: false,
      },
      {
        id: "session",
        kind: "session",
        title: gt("Session"),
        subtitle: null,
        scope: { kind: "session" },
        diff: null,
        isLoading: false,
      },
      ...turns.map((turn, position): CheckoutSection => {
        const ownIndex = turn.indexes[REVIEW_ROOT_REPOSITORY];
        return {
          id:
            ownIndex === undefined
              ? `turn:${turn.id}`
              : getReviewSectionIdForCheckpoint({ checkpointTurnCount: ownIndex + 1 }),
          kind: "turn",
          title: gt("Turn {count}", {
            count:
              repositories.length === 0 && ownIndex !== undefined
                ? ownIndex + 1
                : turns.length - position,
          }),
          subtitle: turn.userMessagePreview || null,
          scope: { kind: "turn", indexes: turn.indexes },
          diff: null,
          isLoading: false,
        };
      }),
    ];
  }, [gt, repositories.length, snapshots.data]);
  const selectedId = resolveReviewSelectedSectionId(sections, cache.selectedSectionId);
  const selected = sections.find((item) => item.id === selectedId)!;
  const reads = reviewDiffReads(repositories, selected.scope);
  const readsKey = JSON.stringify(reads);
  const diff = useHostSettingsRead(
    controller.hostId,
    useCallback(
      async (api: HostApi) => {
        const context = controller.context();
        const wanted: typeof reads = JSON.parse(readsKey);
        if (wanted.length === 1) {
          const patch = (await api.diff(context, wanted[0]!.request))?.patch ?? null;
          return patch === null ? null : combinedReviewPatch([{ ...wanted[0]!, patch }]);
        }
        const answers = await Promise.all(
          wanted.map(async (read) => ({
            ...read,
            patch: (await api.diff(context, read.request).catch(() => null))?.patch ?? null,
          })),
        );
        return answers.every((answer) => answer.patch === null) && answers.length > 0
          ? null
          : combinedReviewPatch(answers);
      },
      [controller, cwd, readsKey],
    ),
    "git.checkoutChanged",
  );
  const loadedSection: CheckoutSection = {
    ...selected,
    diff: diff.data?.diff ?? null,
    isLoading: !diff.error && diff.data === undefined,
  };
  const selectedSection: CheckoutSection = diff.data?.groups
    ? { ...loadedSection, repositoryGroups: diff.data.groups }
    : loadedSection;
  return {
    reviewSections: sections.map((item) => (item.id === selectedId ? selectedSection : item)),
    selectedSection,
    isSelectedSectionPending: selectedSection.isLoading || diff.isRefreshing,
    error: diff.error ?? (diff.data === null ? gt("Diff unavailable") : snapshots.error),
    selectSection: (id: string) => {
      if (cache.threadKey) setReviewSelectedSectionId(cache.threadKey, id);
    },
    refreshSelectedSection: async () => {
      diff.refresh();
      snapshots.refresh();
      summary.refresh();
    },
  };
}
