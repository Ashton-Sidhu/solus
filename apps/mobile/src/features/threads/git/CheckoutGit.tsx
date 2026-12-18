import { useCallback } from "react";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { BranchRef } from "@solus/contracts/git-types";
import { hostPathBaseName, sameHostPath } from "@solus/contracts/host-path";
import { isSessionPullRequestDismissed, pullRequestIdentityOf } from "@solus/contracts/session-pull-requests";
import { resourceRoleAtLeast } from "@solus/contracts/sharing";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { ConversationController } from "@solus-mobile/features/conversation/conversation-controller";
import type { CheckoutTarget, GitActionInput } from "@solus-mobile/features/git/checkout-git";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { GitBranchesForm } from "./GitBranchesSheet";
import {
  gitRepositoryRouteParams,
  type GitRepositoryRouteParams,
} from "./git-repository-target";
import { checkoutGitTarget, type CheckoutGitTarget } from "./checkout-git";
import { solus } from "../../../runtime";
import { useSessionController, useSessionFolders } from "../use-session-controller";

type GitTarget = { environmentId: string; threadId: string };

export function useCheckoutStatus(
  hostId: string,
  cwd: string,
  detail: "summary" | "full",
  enabled = true,
) {
  const isFocused = useIsFocused();
  return useHostQuery(
    solus.git.status,
    enabled && isFocused ? solus.git.status.key(hostId, { cwd, detail }) : null,
  );
}

export function useFolderBranch(hostId: string, cwd: string, enabled = true) {
  const read = useCheckoutStatus(hostId, cwd, "summary", enabled);
  return { data: read.data?.checkout, error: read.error?.message };
}

export function useCheckoutBranchList(hostId: string | null, cwd: string | null, query = "") {
  const isFocused = useIsFocused();
  const key =
    hostId !== null && cwd !== null && isFocused
      ? solus.git.branches.key(hostId, { cwd, query })
      : null;
  const read = useHostQuery(solus.git.branches, key);
  const loadMore = useCallback(() => {
    if (key !== null) void solus.git.loadMoreBranches(key);
  }, [key]);
  return {
    ...read,
    loadMore,
    isLoadingMore: read.isRefreshing && key !== null && solus.git.isLoadingMoreBranches(key),
  };
}

export function useCheckoutPullRequest(hostId: string, sessionId: string, url?: string) {
  const session = useListened(solus.threads.changes, () => solus.threads.thread(hostId, sessionId));
  const state = useListened(solus.threadList.changes, () =>
    session && solus.threadList.facts().pullRequests.get(session.key),
  );
  const isDismissed = isSessionPullRequestDismissed(
    state ? state.dismissed : session?.record.dismissedPullRequests,
    url,
  );
  const canEdit = useListened(solus.connections.changes, () =>
    solus.connections.existing(hostId)?.state.readiness === "ready" &&
    resourceRoleAtLeast(session?.record.role ?? "none", "editor"),
  );
  const setLinked = url && canEdit ? async (linked: boolean) => {
    const identity = pullRequestIdentityOf(url);
    if (!identity) return;
    if (linked) await solus.threadList.linkPullRequest(hostId, sessionId, url);
    else await solus.threadList.unlinkPullRequest(hostId, sessionId, identity);
  } : null;
  return { isDismissed, setLinked };
}

export function useCheckoutGitTarget(
  controller: ConversationController,
  params: GitTarget & GitRepositoryRouteParams,
): CheckoutGitTarget {
  const folders = useSessionFolders(params);
  return checkoutGitTarget(controller.run.workingDirectory, folders, params);
}

export function sessionCheckout(
  controller: ConversationController,
  cwd: string,
  target?: Pick<CheckoutGitTarget, "repository" | "folder">,
): CheckoutTarget {
  const folder = target?.folder;
  const isSessionCheckout = target?.repository === undefined;
  return {
    hostId: controller.hostId,
    cwd,
    context: () => (folder ? controller.folderContext(folder) : controller.context()),
    isCurrent: () =>
      controller.mayDrive &&
      (isSessionCheckout
        ? controller.run.workingDirectory === cwd
        : folder !== undefined &&
          controller.sessionFolders.some((each) => sameHostPath(each.path, folder.path))),
    ...(controller.canChooseStart &&
      !folder && {
        chooseBranch: async (branch: Pick<BranchRef, "name" | "remoteOnly">, create: boolean) => {
          const error = await controller.chooseCheckoutBranch(branch, { create, cwd });
          if (error) throw new Error(error);
        },
      }),
  };
}

export function useCheckoutGit(
  controller: ConversationController,
  cwd: string,
  target?: Pick<CheckoutGitTarget, "repository" | "folder">,
  includeDetails = true,
  enabled = true,
) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const hostId = controller.hostId;
  const repository = target?.repository;
  const folder = target?.folder;
  const read = useCheckoutStatus(hostId, cwd, includeDetails ? "full" : "summary", enabled);
  const status = read.data?.checkout ?? null;
  const work = useListened(solus.git.changes, () => solus.git.workOf(hostId, cwd));
  const pullRequest = useCheckoutPullRequest(hostId, controller.run.sessionId, status?.pr?.url);
  const mayWriteGit = useListened(
    solus.connections.changes,
    () =>
      solus.connections.state(hostId)?.readiness === "ready" &&
      solus.connections.may(hostId, "host.git.write"),
  );
  const report = (error: unknown) =>
    Dialog.alert(gt("Could not complete action"), errorDisplayMessage(error, m) ?? String(error));
  const perform = async (input: GitActionInput) => {
    const result = await settle(() =>
      solus.git.runAction(sessionCheckout(controller, cwd, target), input),
    );
    if (!result.ok) {
      report(result.error);
      return false;
    }
    if (result.value.cancelled) {
      const { push, commit } = result.value;
      if (push.status === "pushed")
        Dialog.alert(gt("The push already reached the remote"), gt("Cancel came too late to stop it."));
      else if (push.status === "unknown")
        Dialog.alert(gt("Push canceled"), gt("Couldn't check whether the remote received it."));
      else if (commit.status === "created")
        Dialog.alert(gt("Push canceled"), gt("The commit stays on this branch."));
      else Dialog.alert(gt("Push canceled"));
      return commit.status === "created";
    }
    return input.action !== "commit" || result.value.commit.status === "created";
  };
  const cancel = async () => {
    const result = await settle(() => solus.git.cancelAction(hostId, cwd));
    if (!result.ok) Dialog.alert(gt("Couldn't cancel the push"), errorDisplayMessage(result.error, m) ?? String(result.error));
  };
  const confirm = (input: GitActionInput, branch: string) =>
    navigation.navigate("GitConfirm", {
      environmentId: hostId,
      threadId: controller.run.sessionId,
      branchName: branch,
      confirmAction: input.action,
      ...(input.commitMessage && { commitMessage: input.commitMessage }),
      ...(input.filePaths && { selectedPaths: [...input.filePaths] }),
      ...gitRepositoryRouteParams(repository),
    });
  const publish = async (name: string, presentRoute: (show: () => void) => void) => {
    if (!name.trim()) {
      Dialog.alert(gt("Enter a repository name."));
      return;
    }
    try {
      const result = await solus.git.publish(sessionCheckout(controller, cwd, target), name.trim());
      if (result === "auth-required") {
        Dialog.confirm({
          title: gt("GitHub sign-in required"),
          message: gt("Connect GitHub on this host, then try publishing again."),
          confirmText: gt("Connect GitHub"),
          onConfirm: () => presentRoute(() =>
            navigation.navigate("SettingsSourceControlProvider", {
              environmentId: controller.hostId,
              kind: "github",
            }),
          ),
        });
      } else {
        Dialog.alert(gt("Published to GitHub"));
      }
    } catch (error) {
      Dialog.alert(gt("Could not publish to GitHub"), error instanceof Error ? error.message : String(error));
    }
  };
  const promptPublish = (presentRoute: (show: () => void) => void = (show) => show()) => {
    Dialog.prompt({
      title: gt("Publish to GitHub"),
      message: gt("Enter a repository name. Solus pushes commits to that repository in your account. If it does not exist, Solus creates a private one."),
      initialValue: hostPathBaseName(cwd),
      confirmText: gt("Publish"),
      onConfirm: (name) => void publish(name, presentRoute),
    });
  };
  const pull = async () => {
    const result = await settle(() => solus.git.sync(sessionCheckout(controller, cwd, target)));
    if (!result.ok) report(result.error);
  };
  return {
    status,
    pullRequest,
    refreshing: read.isRefreshing,
    error: read.error ? (errorDisplayMessage(read.error, m) ?? String(read.error)) : null,
    refresh: () => solus.git.refreshCheckout(hostId, cwd),
    work,
    busy: work !== null,
    perform,
    cancel,
    promptPublish,
    confirm,
    pull,
    canWrite: mayWriteGit && controller.mayDrive && (repository === undefined || !!folder),
  };
}

export function useCheckoutGitControls(
  controller: ConversationController,
  cwd: string,
  draft: boolean,
  enabled = true,
) {
  const git = useCheckoutGit(controller, cwd, undefined, false, enabled);
  const hostId = controller.hostId;
  const sessionId = controller.run.sessionId;
  const folders = useSessionFolders({ environmentId: hostId, threadId: sessionId });
  return {
    hostId,
    sessionId,
    hasSession: !draft,
    tracksRepositories: folders.some((folder) => folder.state === "git"),
    gitStatus: git.status,
    branchPullRequestDismissed: git.pullRequest.isDismissed,
    work: git.work,
    onCancelAction: git.cancel,
    canWriteGit: git.canWrite,
    onPull: git.pull,
    onPublish: git.promptPublish,
    confirmDefaultBranchAction: git.confirm,
    onRunAction: git.perform,
  };
}

export function useCheckoutCommit(controller: ConversationController, target?: CheckoutGitTarget) {
  const cwd = target?.cwd ?? controller.run.workingDirectory;
  const git = useCheckoutGit(controller, cwd, target);
  const isFocused = useIsFocused();
  const files = useHostQuery(
    solus.git.changedFiles,
    isFocused
      ? solus.git.changedFiles.key(controller.hostId, {
          sessionId: controller.run.sessionId,
          repositoryPath: target?.folder?.path ?? null,
        })
      : null,
  );
  return { git, files };
}

export function CheckoutBranches({ route }: StaticScreenProps<GitTarget>) {
  const gt = useGT();
  const controller = useSessionController(route.params);
  return controller ? (
    <Branches key={JSON.stringify(route.params)} controller={controller} />
  ) : (
    <EmptyState
      title={gt("Session unavailable")}
      detail={gt("Open the session to view branches.")}
    />
  );
}

function Branches({ controller }: { controller: ConversationController }) {
  const gt = useGT();
  const m = useMessages();
  const cwd = controller.run.workingDirectory;
  const git = useCheckoutGit(controller, cwd);
  const branches = useCheckoutBranchList(controller.hostId, cwd);
  const checkout = useCallback(
    async (branch: Pick<BranchRef, "name" | "remoteOnly">, create: boolean) => {
      if (!controller.canChooseStart) return false;
      const result = await settle(() =>
        solus.git.switchBranch(sessionCheckout(controller, cwd), branch, { create }),
      );
      if (!result.ok)
        Dialog.alert(
          gt("Could not change branch"),
          errorDisplayMessage(result.error, m) ?? String(result.error),
        );
      return result.ok;
    },
    [controller, cwd, gt, m],
  );
  const switchTo = useCallback((branch: BranchRef) => checkout(branch, false), [checkout]);
  const create = useCallback(
    (name: string) => checkout({ name, remoteOnly: false }, true),
    [checkout],
  );
  const error = branches.error ? (errorDisplayMessage(branches.error, m) ?? null) : git.error;
  if (error)
    return (
      <EmptyState
        title={gt("Branches unavailable")}
        detail={error}
        actionLabel={gt("Retry")}
        onAction={git.refresh}
      />
    );
  return (
    <GitBranchesForm
      currentWorktreePath={cwd}
      branches={branches.data?.refs ?? null}
      loadMore={branches.data?.nextCursor != null ? branches.loadMore : undefined}
      isLoadingMore={branches.isLoadingMore}
      busy={git.busy}
      canChangeBranch={controller.canChooseStart && git.canWrite}
      checkout={switchTo}
      create={create}
    />
  );
}
