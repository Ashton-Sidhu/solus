import { msg, useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import type {
  CheckoutStatus,
  CheckoutWork,
  GitActionInput,
} from "@solus-mobile/features/git/checkout-git";
import { useNavigation } from "@react-navigation/native";

import type { MessageResolver } from "../../i18n/messages";
import {
  PULL_REQUEST_TERMS,
  requiresDefaultBranchConfirmation,
  resolveQuickAction,
} from "./git/git-actions";
import { compactMenuBranchLabel } from "./ThreadGitControls.logic";

function compactMenuStatus(gitStatus: CheckoutStatus | null, resolve: MessageResolver, branchPullRequestDismissed = false): string {
  if (!gitStatus) {
    return resolve(msg("Checking status"));
  }
  if (!gitStatus.isRepo) {
    return resolve(msg("Not a repo"));
  }

  const parts: string[] = [];
  if (gitStatus.hasWorkingTreeChanges) {
    parts.push(
      resolve(
        msg("{count, plural, one {{count} changed} other {{count} changed}}", {
          count: gitStatus.workingTree.files.length,
        }),
      ),
    );
  } else if (gitStatus.aheadCount === 0 && gitStatus.behindCount === 0) {
    parts.push(resolve(msg("Clean", { $context: "git working tree has no changes" })));
  }
  if (gitStatus.aheadCount > 0) {
    parts.push(
      resolve(
        msg("{count, plural, one {{count} ahead} other {{count} ahead}}", {
          count: gitStatus.aheadCount,
        }),
      ),
    );
  }
  if (gitStatus.behindCount > 0) {
    parts.push(
      resolve(
        msg("{count, plural, one {{count} behind} other {{count} behind}}", {
          count: gitStatus.behindCount,
        }),
      ),
    );
  }
  if (!branchPullRequestDismissed && gitStatus.pr) {
    parts.push(`${PULL_REQUEST_TERMS.shortLabel} #${gitStatus.pr.number}`);
  }

  return parts.join(" · ");
}

type QuickActionIcon =
  | "arrow.down.circle"
  | "arrow.up.right.circle"
  | "checkmark.circle"
  | "arrow.up.circle";

export type ThreadGitMenuProps = {
  readonly draftKey?: string;
  readonly hostId: string;
  readonly sessionId: string;
  readonly hasSession: boolean;
  readonly canWriteGit: boolean;
  readonly confirmDefaultBranchAction: (input: GitActionInput, branchName: string) => void;
  readonly tracksRepositories: boolean;
  readonly gitStatus: CheckoutStatus | null;
  readonly branchPullRequestDismissed: boolean;
  readonly work: CheckoutWork | null;
  readonly onOpenGitInspector?: () => void;
  readonly onPull: () => Promise<void>;
  readonly onPublish: () => void;
  readonly onRunAction: (input: GitActionInput) => Promise<boolean>;
  readonly onCancelAction?: () => Promise<void>;
};

function useThreadGitControlModel(props: ThreadGitMenuProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const openPullRequest = useOpenPullRequest();
  const { hostId, sessionId, gitStatus, work, onPull, onRunAction } = props;

  const isRepo = gitStatus?.isRepo ?? true;
  const currentBranchLabel =
    gitStatus?.refName ??
    (!isRepo
      ? gt("Git unavailable")
      : gitStatus
        ? gt("Detached HEAD")
        : gt("Loading branches…"));
  const isDefaultRef = gitStatus?.isDefaultRef ?? false;

  const quickAction = (() => {
    if (!isRepo) {
      return {
        label: gt("Git unavailable"),
        disabled: true,
        kind: "show_hint" as const,
        hint: gt("This workspace is not a git repository."),
      };
    }
    const action = resolveQuickAction(
      gitStatus,
      work !== null,
      isDefaultRef,
      gitStatus?.hasPrimaryRemote ?? false,
      messages,
    );
    if (work?.phase) return { ...action, hint: work.phase };
    return !props.canWriteGit && action.kind !== "open_pr" && action.kind !== "show_hint"
      ? {
          ...action,
          disabled: true,
          hint: gt("This connection cannot change source control."),
        }
      : action;
  })();

  const quickActionHint = quickAction.disabled
    ? (quickAction.hint ?? gt("This action is unavailable."))
    : null;

  const quickActionIcon: QuickActionIcon = (() => {
    if (quickAction.kind === "run_pull") return "arrow.down.circle";
    if (quickAction.kind === "publish") return "arrow.up.circle";
    if (quickAction.kind === "open_pr") return "arrow.up.right.circle";
    if (quickAction.kind === "run_action") {
      if (quickAction.action === "commit") return "checkmark.circle";
      if (quickAction.action === "push" || quickAction.action === "commit_push")
        return "arrow.up.circle";
    }
    return "arrow.up.right.circle";
  })();

  const openExistingPr = async () => {
    const term = "pr";
    const prUrl = gitStatus?.pr?.url;
    if (!prUrl) {
      Dialog.alert(
        gt("{term, select, mr {No open MR} cr {No open change request} other {No open PR}}", {
          term,
        }),
        gt(
          "{term, select, mr {This branch does not have an open merge request.} cr {This branch does not have an open change request.} other {This branch does not have an open pull request.}}",
          { term },
        ),
      );
      return;
    }
    if (!(await openPullRequest(prUrl))) {
      Dialog.alert(
        gt(
          "{term, select, mr {Unable to open MR} cr {Unable to open change request} other {Unable to open PR}}",
          { term },
        ),
        gt(
          "{term, select, mr {The merge request could not be opened.} cr {The change request could not be opened.} other {The pull request could not be opened.}}",
          { term },
        ),
      );
    }
  };

  const runActionWithPrompt = async (input: GitActionInput) => {
    if (!props.canWriteGit) return;
    const branchName = gitStatus?.refName;
    if (
      branchName &&
      !input.onFeatureBranch &&
      requiresDefaultBranchConfirmation(input.action, isDefaultRef)
    ) {
      if (!props.hasSession) {
        Dialog.alert(
          gt("Choose a feature branch"),
          gt("Switch branches before publishing changes from this draft."),
        );
        return;
      }
      props.confirmDefaultBranchAction(input, branchName);
      return;
    }

    await onRunAction(input);
  };

  const runQuickAction = async () => {
    if (quickAction.disabled) return;
    if (quickAction.kind === "publish") return props.onPublish();
    if (quickAction.kind === "open_pr") {
      await openExistingPr();
      return;
    }
    if (quickAction.kind === "run_pull") {
      await onPull();
      return;
    }
    if (quickAction.kind === "run_action" && quickAction.action) {
      await runActionWithPrompt({ action: quickAction.action });
    }
  };

  const openReview = () => {
    navigation.navigate("ThreadReview", {
      ...(props.draftKey && { draftKey: props.draftKey }),
      environmentId: hostId,
      threadId: sessionId,
    });
  };

  const openGitInspector = () => {
    if (props.onOpenGitInspector) {
      props.onOpenGitInspector();
      return;
    }
    navigation.navigate("GitOverview", {
      ...(props.draftKey && { draftKey: props.draftKey }),
      environmentId: hostId,
      threadId: sessionId,
    });
  };

  return {
    currentBranchLabel,
    isRepo,
    openGitInspector,
    openReview,
    quickAction,
    quickActionHint,
    quickActionIcon,
    runQuickAction,
  };
}

export function useThreadGitMenuDefinition(props: ThreadGitMenuProps): AppBarMenu | null {
  const model = useThreadGitControlModel(props);
  const gt = useGT();
  const messages = useMessages();
  const repositoriesOnly = !model.isRepo && props.tracksRepositories;
  return {
    title: gt("Git controls"),
    icon: "point.topleft.down.curvedto.point.bottomright.up",
    separateBackground: false,
    items: [
      ...(repositoriesOnly
        ? []
        : [
            {
              id: "git-status",
              title: compactMenuBranchLabel(model.currentBranchLabel),
              icon: "point.topleft.down.curvedto.point.bottomright.up",
              disabled: true,
              subtitle: compactMenuStatus(props.gitStatus, messages, props.branchPullRequestDismissed),
              onPress: () => {},
            },
            ...(props.branchPullRequestDismissed && model.quickAction.kind === "open_pr"
              ? []
              : [{
                  id: "git-quick-action",
                  title: model.quickAction.label,
                  icon: model.quickActionIcon,
                  disabled: model.quickAction.disabled,
                  subtitle: model.quickActionHint ?? undefined,
                  onPress: () => {
                    void model.runQuickAction();
                  },
                }]),
            ...(props.work?.cancel && props.onCancelAction
              ? [{
                  id: "git-cancel-action",
                  title: props.work.cancel === "requested" ? gt("Canceling push…") : gt("Cancel push"),
                  icon: "xmark",
                  disabled: props.work.cancel === "requested",
                  subtitle: gt("Commits stay on this branch."),
                  onPress: () => {
                    void props.onCancelAction?.();
                  },
                }]
              : []),
          ]),
      {
        id: "git-review",
        title: gt("Review changes"),
        icon: "text.bubble",
        disabled: !(model.isRepo || repositoriesOnly) || !props.hasSession,
        subtitle:
          !props.hasSession
            ? gt("Available after the first message")
            : repositoriesOnly
              ? gt("Turn diffs")
              : gt("Turn diffs and worktree changes"),
        onPress: model.openReview,
      },
      {
        id: "git-more",
        title: gt("More", { $context: "menu item that opens more git actions" }),
        icon: "ellipsis",
        disabled: !props.hasSession,
        subtitle:
          !props.hasSession
            ? gt("Available after the first message")
            : repositoriesOnly
              ? gt("Repositories")
              : props.tracksRepositories
                ? gt("Commit, branches, repositories")
                : gt("Commit, files, branches"),
        onPress: model.openGitInspector,
      },
    ],
  };
}
