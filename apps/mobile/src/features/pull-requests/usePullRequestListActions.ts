import {
  pullRequestSelectionKey,
  type PullRequestRow,
} from "@solus-mobile/features/prs/lib/pull-request-list";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import type { PrStateAction, PullRequest } from "@solus/contracts/providers";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import * as Dialog from "../../components/ui/Dialog";
import type { MenuProps } from "../../components/ui/Menu.types";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { solus } from "../../runtime";
import { useOpenWorkspaceDetail } from "../layout/useOpenWorkspaceDetail";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { copyPullRequestLink, sharePullRequestLink } from "./pullRequestLink";
import type { PullRequestParams } from "./pullRequestRef";

const STATE_ACTIONS: readonly PrStateAction[] = ["close", "reopen", "ready", "draft"];

export function pullRequestRowParams(row: PullRequestRow): PullRequestParams {
  return {
    environmentId: row.hostId,
    projectId: row.projectPath,
    host: row.pr.baseRepo.host,
    repository: `${row.pr.baseRepo.owner}/${row.pr.baseRepo.repo}`,
    number: row.pr.number,
  };
}

const allows = (pr: PullRequest, action: PrStateAction) =>
  pr.capabilities.actions.includes(action) && pr.viewerPermissions.actions.includes(action);

export function usePullRequestListActions(writableHostIds: ReadonlySet<string>) {
  const gt = useGT();
  const messages = useMessages();
  const selectDetail = useSelectWorkspaceDetail();
  const openDetail = useOpenWorkspaceDetail();
  const pending = useRef(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const actionLabel = (action: PrStateAction) =>
    action === "close"
      ? gt("Close pull request")
      : action === "reopen"
        ? gt("Reopen pull request")
        : action === "ready"
          ? gt("Mark ready for review")
          : gt("Convert to draft");
  const perform = async (row: PullRequestRow, action: PrStateAction) => {
    if (pending.current) return;
    pending.current = true;
    setBusyKey(pullRequestSelectionKey(row.hostId, row.pr));
    const result = await settle(() =>
      solus.pullRequestActions.setLifecycle(
        { hostId: row.hostId, projectPath: row.projectPath, number: row.pr.number },
        action,
        row.pr.headSha,
      ),
    );
    pending.current = false;
    setBusyKey(null);
    if (!result.ok)
      Dialog.alert(
        gt("Couldn't update this pull request"),
        errorDisplayMessage(result.error, messages) ?? gt("Try again."),
      );
  };
  const select = (row: PullRequestRow, action: string) => {
    const params = pullRequestRowParams(row);
    if (action === "open") {
      selectDetail({ name: "PullRequest", params });
      return;
    }
    if (action === "request-review") {
      openDetail(
        { name: "PullRequest", params },
        { name: "PullRequestReviewers", params },
      );
      return;
    }
    if (action === "copy") {
      copyPullRequestLink(row.pr);
      return;
    }
    if (action === "provider") {
      void tryOpenExternalUrl(row.pr.url, "pull-request");
      return;
    }
    if (action === "share") {
      sharePullRequestLink(row.pr);
      return;
    }
    const supported = STATE_ACTIONS.find((value) => value === action);
    if (!supported) return;
    const label = actionLabel(supported);
    Dialog.alert(gt("{action}?", { action: label }), `#${row.pr.number} · ${row.pr.title}`, [
      { text: gt("Cancel"), style: "cancel" },
      {
        text: label,
        style: supported === "close" ? "destructive" : "default",
        onPress: () => void perform(row, supported),
      },
    ]);
  };
  const actions = (row: PullRequestRow): MenuProps["actions"] => {
    const { pr } = row;
    const writable = writableHostIds.has(row.hostId);
    const stateAction: PrStateAction | null =
      pr.state === "open" ? (pr.draft ? "ready" : "draft") : pr.state === "closed" ? "reopen" : null;
    return [
      { id: "open", title: gt("Open pull request"), image: "arrow.up.right" },
      ...(writable &&
      pr.state === "open" &&
      pr.capabilities.reviewerRequests &&
      pr.viewerPermissions.requestReviewers
        ? [{ id: "request-review", title: gt("Request review"), image: "person.badge.plus" }]
        : []),
      ...(writable && stateAction && allows(pr, stateAction)
        ? [
            {
              id: stateAction,
              title: actionLabel(stateAction),
              image: stateAction === "reopen" ? "arrow.clockwise" : "pencil",
            },
          ]
        : []),
      ...(writable && pr.state === "open" && allows(pr, "close")
        ? [
            {
              id: "close",
              title: actionLabel("close"),
              image: "xmark",
              attributes: { destructive: true },
            },
          ]
        : []),
      { id: "share", title: gt("Share…"), image: "square.and.arrow.up" },
      { id: "copy", title: gt("Copy link"), image: "link" },
      { id: "provider", title: gt("Open on GitHub"), image: "safari" },
    ];
  };
  return { actions, select, busyKey };
}
