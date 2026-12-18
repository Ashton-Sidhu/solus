import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";
import { View } from "react-native";

import { SheetHeader } from "../../../components/ui/SheetHeader";
import { FitSheet } from "../../../components/ui/FitSheet";
import { SheetIntro } from "../../../components/ui/SheetIntro";
import type { GitRepositoryRouteParams } from "./git-repository-target";
import type { ConversationController } from "@solus-mobile/features/conversation/conversation-controller";
import { EmptyState } from "../../../components/ui/EmptyState";
import { useCheckoutGit, useCheckoutGitTarget } from "./CheckoutGit";
import { useSessionController } from "../use-session-controller";
import { resolveDefaultBranchActionDialogCopy } from "./git-actions";
import { SheetActionButton } from "./gitSheetComponents";

type GitConfirmSheetProps = StaticScreenProps<
  {
    readonly environmentId: string;
    readonly threadId: string;
    readonly confirmAction?: string;
    readonly branchName?: string;
    readonly commitMessage?: string;
    readonly selectedPaths?: string[];
  } & GitRepositoryRouteParams
>;

export function GitConfirmSheet(props: GitConfirmSheetProps) {
  const controller = useSessionController(props.route.params);
  return controller ? (
    <Confirmation params={props.route.params} controller={controller} />
  ) : (
    <EmptyState title="Session unavailable" detail="Reconnect to confirm the Git action." />
  );
}

function Confirmation({
  params,
  controller,
}: {
  params: GitConfirmSheetProps["route"]["params"];
  controller: ConversationController;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const target = useCheckoutGitTarget(controller, params);
  const git = useCheckoutGit(controller, target.cwd, target);
  const action = params.confirmAction;
  const confirmAction =
    action === "push" ||
    action === "create_pull_request" ||
    action === "commit_push" ||
    action === "commit_push_pull_request"
      ? action
      : undefined;
  const branchName = params.branchName ?? "";
  const includesCommit = confirmAction?.startsWith("commit") === true;
  const canWriteSourceControl =
    !!confirmAction &&
    !!git.status &&
    git.status.refName === branchName &&
    git.canWrite &&
    !git.busy;
  const canCreateFeatureBranch = canWriteSourceControl;
  const copy = useMemo(
    () =>
      confirmAction
        ? resolveDefaultBranchActionDialogCopy(
            { action: confirmAction, branchName, includesCommit },
            messages,
          )
        : null,
    [branchName, confirmAction, includesCommit, messages],
  );

  const run = async (featureBranch: boolean) => {
    if (!confirmAction || !canWriteSourceControl || (featureBranch && !canCreateFeatureBranch))
      return;
    const completed = await git.perform({
      action: confirmAction,
      onFeatureBranch: featureBranch,
      expectedBranch: branchName,
      ...(params.commitMessage && { commitMessage: params.commitMessage }),
      ...(params.selectedPaths && { filePaths: params.selectedPaths }),
    });
    if (completed && navigation.isFocused()) navigation.goBack();
  };
  return (
    <FitSheet
      header={<SheetHeader title={gt("Confirm action")} onClose={() => navigation.goBack()} />}
      showsVerticalScrollIndicator={false}
    >
      <SheetIntro
        eyebrow={gt("Confirm", { $context: "eyebrow label above a confirmation title" })}
        title={copy?.title ?? gt("Run action on default branch?")}
        description={copy?.description ?? gt("Choose how to continue.")}
      />

      <View className="gap-3">
        <SheetActionButton
          icon="arrow.right.circle"
          label={copy?.continueLabel ?? gt("Continue")}
          disabled={!canWriteSourceControl}
          onPress={() => void run(false)}
        />
        <SheetActionButton
          icon="arrow.branch"
          label={gt("Feature branch & continue")}
          disabled={!canCreateFeatureBranch}
          tone="primary"
          onPress={() => void run(true)}
        />
        {git.work?.cancel ? (
          <SheetActionButton
            icon="xmark"
            label={git.work.cancel === "requested" ? gt("Canceling push…") : gt("Cancel push")}
            disabled={git.work.cancel === "requested"}
            onPress={() => void git.cancel()}
          />
        ) : null}
      </View>
    </FitSheet>
  );
}
