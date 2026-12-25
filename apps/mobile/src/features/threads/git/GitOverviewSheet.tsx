import { Linking } from "react-native";
import { EmptyState } from "../../../components/ui/EmptyState";
import { FilePreviewLoading } from "../../files/FilePreviewFeedback";
import type { ConversationController } from "@solus-mobile/features/conversation/conversation-controller";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { selectSessionFolders, selectWorkingDirectory } from "@solus-mobile/features/conversation/meta-answers";
import { useSessionStore } from "../use-session-controller";
import { SessionLocationRows } from "./SessionLocationRows";
import { checkoutGitTarget } from "./checkout-git";
import { useCheckoutGit } from "./CheckoutGit";
import { solus } from "../../../runtime";
import { sessionFolderActions, sessionFolderMark } from "./session-repositories";
import { ThreadRepositoryRows } from "./ThreadRepositoryRows";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { GitActionInput } from "@solus-mobile/features/git/checkout-git";
import { isTaskFolderPath, type SessionFolder } from "@solus/contracts/projects";
import * as Dialog from "../../../components/ui/Dialog";
import {
  buildMenuItems,
  getGitActionDisabledReason,
  requiresDefaultBranchConfirmation,
  unpushedCommitCount,
} from "./git-actions";
import {
  CommonActions,
  StackActions,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { use, useCallback, useEffect, useState } from "react";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";

import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppBar } from "../../../components/ui/AppBar";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { groupedListInsets } from "../../../components/ui/listMetrics";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { SheetPane } from "../../../components/ui/SheetPane";
import { InspectorSheetContext } from "../../layout/workspace-inspector-sheet";
import { AppText as Text } from "../../../components/ui/AppText";
import {
  gitRepositoryRouteParams,
  type GitRepositoryRouteParams,
  type GitRepositoryTarget,
} from "./git-repository-target";
import { menuItemIconName, statusSummary } from "./gitSheetComponents";

type GitOverviewSheetProps = StaticScreenProps<
  {
    readonly environmentId: string;
    readonly threadId: string;
    readonly draftKey?: string;
  } & GitRepositoryRouteParams
> & {
  readonly presentation?: "sheet" | "inspector";
};

export function GitOverviewSheet(props: GitOverviewSheetProps) {
  const navigation = useNavigation();
  const { environmentId, threadId } = props.route.params;
  const gt = useGT();
  const store = useSessionStore(props.route.params);
  const isBlankLink = environmentId.trim().length === 0 || threadId.trim().length === 0;
  useEffect(() => {
    if (isBlankLink) navigation.goBack();
  }, [isBlankLink, navigation]);
  if (isBlankLink) return null;
  return store ? (
    <GitOverviewSheetContent {...props} store={store} />
  ) : (
    <EmptyState
      title={gt("Session unavailable")}
      detail={gt("Open the session to view source control.")}
    />
  );
}

function SessionFolderActionRows(props: {
  readonly controller: ConversationController;
  readonly folder: SessionFolder;
  readonly canWriteGit: boolean;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { controller, folder } = props;
  const actions = sessionFolderActions(folder);
  const [isChanging, setIsChanging] = useState(false);
  const change = (failureTitle: string, run: () => Promise<void>) => {
    if (isChanging) return Promise.resolve();
    setIsChanging(true);
    return run()
      .then(props.onChanged, (error) =>
        Dialog.alert(failureTitle, error instanceof Error ? error.message : String(error)),
      )
      .then(() => setIsChanging(false));
  };
  if (!actions.tracksWithGit && !actions.attaches && !actions.detaches) return null;
  return (
    <ListSection>
      {actions.tracksWithGit ? (
        <ListRow
          icon="plus"
          label={gt("Track with Git")}
          disabled={!props.canWriteGit || isChanging}
          onPress={() =>
            void change(gt("Could not make a repository"), () =>
              controller.trackFolderWithGit(folder.path),
            )
          }
        />
      ) : null}
      {actions.attaches ? (
        <ListRow
          icon="folder.badge.plus"
          label={gt("Attach")}
          disabled={!controller.mayDrive || isChanging}
          onPress={() =>
            void change(gt("Could not attach the folder"), () =>
              controller.attachFolder(folder.path),
            )
          }
        />
      ) : null}
      {actions.detaches ? (
        <ListRow
          icon="xmark"
          label={gt("Detach")}
          disabled={!controller.mayDrive || isChanging}
          onPress={() =>
            void change(gt("Could not detach the folder"), async () => {
              await controller.detachFolder(folder.path);
              if (navigation.isFocused()) navigation.goBack();
            })
          }
        />
      ) : null}
    </ListSection>
  );
}

function sheetHeading(
  repository: GitRepositoryTarget | undefined,
  branch: string,
  summary: string,
  isRepo: boolean,
) {
  if (!repository) return { title: branch, subtitle: summary };
  return {
    title: repository.name,
    subtitle: isRepo ? [branch, summary].filter(Boolean).join(" · ") : summary,
  };
}

function RepositoryWorktree({ folder }: { folder?: SessionFolder }) {
  const gt = useGT();
  if (!folder || sessionFolderMark(folder) !== "worktree") return null;
  return (
    <ListSection title={gt("Worktree")}>
      <Text selectable textRole="footnote" className="p-4 text-foreground-muted">
        {folder.path}
      </Text>
    </ListSection>
  );
}

function LinkedFolderNotice(props: { readonly hostId: string; readonly cwd: string }) {
  const gt = useGT();
  const taskFolder = useHostQuery(
    solus.git.taskFolders,
    isTaskFolderPath(props.cwd)
      ? solus.git.taskFolders.key(props.hostId, { path: props.cwd })
      : null,
  );
  if (!taskFolder.data || taskFolder.data.primaryIsWorktree) return null;
  return (
    <ListSection title={gt("Linked folder")}>
      <Text selectable textRole="footnote" className="p-4 text-foreground-muted">
        {gt("An edit here changes the original file.")}
      </Text>
    </ListSection>
  );
}

function GitOverviewSheetContent(
  props: GitOverviewSheetProps & { store: ConversationStore },
) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const presentation = props.presentation ?? "sheet";
  const isInspector = presentation === "inspector";
  const closeInspectorSheet = use(InspectorSheetContext);
  const presentRoute = (present: () => void) =>
    closeInspectorSheet ? closeInspectorSheet(present) : present();
  const environmentId = props.route.params.environmentId;
  const threadId = props.route.params.threadId;
  const { controller } = props.store;
  const openRepository = useCallback(
    (repository: GitRepositoryTarget) => {
      const present = () =>
        navigation.dispatch(
          StackActions.push("GitOverview", {
            environmentId: String(environmentId),
            threadId: String(threadId),
            ...gitRepositoryRouteParams(repository),
          }),
        );
      if (closeInspectorSheet) closeInspectorSheet(present);
      else present();
    },
    [closeInspectorSheet, navigation, environmentId, threadId],
  );
  const cwd = useConversationMeta(props.store, selectWorkingDirectory);
  const folders = useConversationMeta(props.store, selectSessionFolders);
  const target = checkoutGitTarget(cwd, folders, props.route.params);
  const { repository, folder } = target;
  const repositoryParams = gitRepositoryRouteParams(repository);
  const git = useCheckoutGit(controller, target.cwd, target);
  const currentBranchLabel =
    git.status?.refName ??
    (git.status?.isRepo
      ? gt("Detached HEAD")
      : git.error || git.status
        ? gt("Git unavailable")
        : gt("Loading branches…"));
  const { isDismissed, setLinked } = git.pullRequest;
  const currentStatusSummary = statusSummary(git.status, m, isDismissed);

  const busy = git.busy,
    canWriteSourceControl = git.canWrite,
    canChangeThreadBranch = git.canWrite && controller.canChooseStart;
  const isRepo = !!git.status?.isRepo,
    hasPrimaryRemote = !!git.status?.hasPrimaryRemote;
  const menuItems = git.status?.isRepo
    ? buildMenuItems(git.status, busy, hasPrimaryRemote, m).filter((item) => !isDismissed || item.kind !== "open_pr")
    : [];
  const sheetMenuItems = menuItems.map((item) => ({
    item: {
      ...item,
      disabled: item.disabled || (!canWriteSourceControl && item.kind !== "open_pr"),
    },
    disabledReason:
      !canWriteSourceControl && item.kind !== "open_pr"
        ? gt("This connection cannot change source control.")
        : item.disabled && git.work?.phase
          ? git.work.phase
          : getGitActionDisabledReason(
            {
              item,
              gitStatus: git.status,
              isBusy: busy,
              hasOriginRemote: hasPrimaryRemote,
            },
            m,
          ),
  }));

  const term = "pr";
  const openExistingPr = () =>
    git.status?.pr &&
    Linking.openURL(git.status.pr.url).catch((error) =>
      Dialog.alert(gt("Could not open pull request"), String(error)),
    );
  const runActionWithPrompt = (input: GitActionInput) => {
    if (
      git.status?.refName &&
      requiresDefaultBranchConfirmation(input.action, git.status.isDefaultRef)
    )
      git.confirm(input, git.status.refName);
    else return git.perform(input);
  };
  const onPressMenuItem = async (item: (typeof menuItems)[number]) => {
    if (item.disabled) return;
    if (item.kind === "open_pr") {
      await openExistingPr();
      return;
    }
    if (!canWriteSourceControl) return;
    if (item.kind === "publish") {
      git.promptPublish(presentRoute);
      return;
    }
    if (item.dialogAction === "commit") {
      presentRoute(() =>
        navigation.navigate("GitCommit", {
          environmentId: String(environmentId),
          threadId: String(threadId),
          ...repositoryParams,
        }),
      );
      return;
    }
    if (item.dialogAction === "push") {
      await runActionWithPrompt({ action: "push" });
      return;
    }
    if (item.dialogAction === "create_pull_request") {
      await runActionWithPrompt({ action: "create_pull_request" });
    }
  };

  const rowStatusDetail = (item: (typeof menuItems)[number]): string | undefined => {
    const status = git.status;
    if (status == null) {
      return undefined;
    }
    if (item.dialogAction === "commit" && status.hasWorkingTreeChanges) {
      const fileCount = status.workingTree?.files.length ?? 0;
      return gt("{count, plural, one {{count} file changed} other {{count} files changed}}", {
        count: fileCount,
      });
    }
    const ahead = unpushedCommitCount(status);
    if (item.dialogAction === "push" && ahead > 0) {
      return gt("{count, plural, one {{count} commit ahead} other {{count} commits ahead}}", {
        count: ahead,
      });
    }
    if (item.kind === "open_pr" && status.pr?.number != null) {
      return gt(
        "{term, select, mr {MR #{number} {state, select, open {open} closed {closed} merged {merged} other {{state}}}} cr {change request #{number} {state, select, open {open} closed {closed} merged {merged} other {{state}}}} other {PR #{number} {state, select, open {open} closed {closed} merged {merged} other {{state}}}}}",
        {
          term,
          number: status.pr.number,
          state: status.pr.state ?? "open",
        },
      );
    }
    return undefined;
  };

  const behindCount = git.status?.behindCount ?? 0;

  const isRefreshing = git.refreshing;
  const handleRefresh = git.refresh;
  const content = (
    <NativeScrollView
      nestedScrollEnabled
      alwaysBounceVertical
      className="flex-1 bg-screen"
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        ...groupedListInsets(isInspector),
        paddingTop: 8,
        paddingBottom: Math.max(insets.bottom, 18) + 18,
      }}
      refreshControl={
        <RefreshControl refreshing={isRefreshing} onRefresh={() => void handleRefresh()} />
      }
    >
      {!repository ? (
        <SessionLocationRows
          hostId={controller.hostId}
          sessionId={threadId}
          cwd={cwd}
          worktreePath={controller.checkoutWorktree}
          isRepository={git.status?.isRepo}
        />
      ) : null}
      {git.error ? (
        <EmptyState
          title={gt("Git unavailable")}
          detail={git.error}
          actionLabel={gt("Retry")}
          onAction={git.refresh}
        />
      ) : !git.status ? (
        <FilePreviewLoading message={gt("Loading repository status…")} />
      ) : null}
      {sheetMenuItems.length > 0 || behindCount > 0 ? (
        <ListSection>
          {sheetMenuItems.map(({ item, disabledReason }) => (
            <ListRow
              key={`${item.id}-${item.label}`}
              icon={menuItemIconName(item.icon)}
              label={item.label}
              description={disabledReason ?? rowStatusDetail(item)}
              disabled={item.disabled}
              onPress={() => void onPressMenuItem(item)}
            />
          ))}
          {git.work?.cancel ? (
            <ListRow
              icon="xmark"
              label={git.work.cancel === "requested" ? gt("Canceling push…") : gt("Cancel push")}
              description={gt("Commits stay on this branch.")}
              disabled={git.work.cancel === "requested"}
              onPress={() => void git.cancel()}
            />
          ) : null}
          {setLinked && git.status?.pr?.state === "open" ? (
            <ListRow
              icon={isDismissed ? "link" : "xmark"}
              label={isDismissed ? gt("Link to this thread") : gt("Unlink from thread")}
              onPress={() => void setLinked(isDismissed).catch((error) =>
                Dialog.alert(
                  isDismissed ? gt("Couldn't link this pull request") : gt("Couldn't unlink this pull request"),
                  error instanceof Error ? error.message : String(error),
                ),
              )}
            />
          ) : null}
          {behindCount > 0 ? (
            <ListRow
              icon="arrow.down.circle"
              label={gt("Pull latest")}
              description={
                canWriteSourceControl
                  ? gt(
                      "{count, plural, one {{count} commit behind upstream} other {{count} commits behind upstream}}",
                      { count: behindCount },
                    )
                  : gt("This connection cannot change source control.")
              }
              disabled={!canWriteSourceControl || busy || !isRepo}
              onPress={() => void git.pull()}
            />
          ) : null}
        </ListSection>
      ) : null}

      {repository ? (
        <>
          {folder ? (
            <SessionFolderActionRows
              controller={controller}
              folder={folder}
              canWriteGit={git.canWrite}
              onChanged={git.refresh}
            />
          ) : (
            <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
              {gt("Not a folder of this thread")}
            </Text>
          )}
        </>
      ) : (
        <>
          <ListSection>
            <ListRow
              icon="text.bubble"
              label={gt("Review changes")}
              description={gt("Inspect changes, uncommitted edits, and turn diffs")}
              disabled={busy || !isRepo}
              onPress={() => {
                const params = { environmentId, threadId, draftKey: props.route.params.draftKey };
                if (presentation === "sheet") {
                  navigation.dispatch(StackActions.replace("ThreadReview", params));
                } else {
                  presentRoute(() =>
                    navigation.dispatch(CommonActions.navigate("ThreadReview", params)),
                  );
                }
              }}
            />
            {controller.canChooseStart ? (
              <ListRow
                icon="arrow.branch"
                label={gt("Choose branch")}
                disabled={!git.canWrite || busy || !isRepo}
                onPress={() =>
                  presentRoute(() =>
                    navigation.navigate("NewTaskBranch", { environmentId, threadId }),
                  )
                }
              />
            ) : null}
            <ListRow
              icon="point.topleft.down.curvedto.point.bottomright.up"
              label={gt("Branches & worktrees")}
              description={
                canChangeThreadBranch
                  ? gt("Switch branch, create branch, or move to a worktree")
                  : gt("View branches and worktrees")
              }
              disabled={busy || !isRepo}
              onPress={() =>
                presentRoute(() =>
                  navigation.navigate("GitBranches", {
                    environmentId: String(environmentId),
                    threadId: String(threadId),
                  }),
                )
              }
            />
          </ListSection>
          <ThreadRepositoryRows
            controller={controller}
            onOpen={openRepository}
          />
          <LinkedFolderNotice hostId={controller.hostId} cwd={controller.run.workingDirectory} />
        </>
      )}
      <RepositoryWorktree folder={folder} />
    </NativeScrollView>
  );

  const refresh = {
    accessibilityLabel: gt("Refresh repository status"),
    disabled: busy || isRefreshing,
    onPress: () => void handleRefresh(),
  };

  return (
    <SheetPane surface={isInspector ? "screen" : "sheet"}>
      <AppBar
        {...sheetHeading(repository, currentBranchLabel, currentStatusSummary, isRepo)}
        hideBottomBorder={!isInspector}
        onClose={isInspector ? undefined : () => navigation.goBack()}
        refresh={refresh}
      />
      <ScreenContent insetHorizontal={isInspector ? true : undefined}>{content}</ScreenContent>
    </SheetPane>
  );
}
