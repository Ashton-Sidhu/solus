import { useListened } from "@solus-mobile/app/app-context";
import type { PullRequestActionKind } from "@solus-mobile/features/prs/pull-request-actions";
import type {
  PullRequestDetail,
  PullRequestRef,
} from "@solus-mobile/features/prs/pull-request-directory";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import type { PrStateAction } from "@solus/contracts/providers";
import { useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { solus } from "../../runtime";
import { pullRequestActionLabel } from "./pullRequestActions";
import type { PullRequestParams } from "./pullRequestRef";
import type { PullRequestScreenPermissions } from "./usePullRequestPermissions";

export type PullRequestStateAction = PrStateAction | "approve-workflows";

export type PullRequestAction = {
  readonly running: PullRequestActionKind | null;
  readonly available: (action: PullRequestStateAction) => boolean;
  readonly perform: (action: PullRequestStateAction) => Promise<void>;
  readonly confirm: (action: PullRequestStateAction, title: string, message: string) => void;
  readonly confirmClose: () => void;
};

export type PullRequestScreen = {
  readonly params: PullRequestParams;
  readonly target: PullRequestRef;
  readonly detail: PullRequestDetail;
  readonly permissions: PullRequestScreenPermissions;
  readonly action: PullRequestAction;
};

export function usePullRequestAction(
  target: PullRequestRef,
  detail: PullRequestDetail | null,
  permissions: PullRequestScreenPermissions,
): PullRequestAction {
  const gt = useGT();
  const m = useMessages();
  const running = useListened(solus.pullRequestActions.changes, () =>
    solus.pullRequestActions.runningOf(target),
  );
  const pr = detail?.overview.pullRequest ?? null;
  const waitingRuns = detail?.workflowRuns?.runs.length ?? 0;
  return useMemo(() => {
    const allowed = (action: PullRequestStateAction) =>
      pr !== null &&
      (action === "approve-workflows"
        ? permissions.canApproveWorkflows && waitingRuns > 0
        : permissions.lifecycle.includes(action));
    const available = (action: PullRequestStateAction) => running === null && allowed(action);
    const perform = async (action: PullRequestStateAction) => {
      if (!pr || !allowed(action) || solus.pullRequestActions.runningOf(target) !== null) return;
      const result = await settle(async (): Promise<unknown> =>
        action === "approve-workflows"
          ? solus.pullRequestActions.approveWorkflowRuns(target, pr.headSha)
          : solus.pullRequestActions.setLifecycle(target, action, pr.headSha),
      );
      if (!result.ok)
        Dialog.alert(
          gt("Couldn't update this pull request"),
          errorDisplayMessage(result.error, m) ?? gt("Try again."),
        );
    };
    const confirm = (action: PullRequestStateAction, title: string, message: string) =>
      Dialog.alert(title, message, [
        { text: gt("Cancel"), style: "cancel" },
        {
          text: title,
          style: action === "close" ? "destructive" : "default",
          onPress: () => void perform(action),
        },
      ]);
    const confirmClose = () =>
      confirm(
        "close",
        pullRequestActionLabel("close", m),
        gt("Close this pull request without merging its changes?"),
      );
    return { running, available, perform, confirm, confirmClose };
  }, [gt, m, running, pr, waitingRuns, permissions, target]);
}
