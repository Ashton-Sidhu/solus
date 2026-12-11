import { parseGitHubPullRequestUrl } from "@solus/contracts/providers";
import type { SessionPullRequestLink } from "@solus/contracts/session-pull-requests";
import { resourceRoleAtLeast } from "@solus/contracts/sharing";
import { useListened } from "@solus-mobile/app/app-context";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { watchRefusalMessage } from "@solus-mobile/features/threads/threadListV2";
import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { MenuProps } from "../../components/ui/Menu.types";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { solus } from "../../runtime";

type MenuAction = MenuProps["actions"][number];

export function linkedPullRequestUrl(reference: string, projectRemote: string | null): string | null {
  const parsed = parseGitHubPullRequestUrl(reference);
  if (parsed) return parsed.url;
  const number = /^#?(\d+)$/.exec(reference.trim())?.[1];
  const [host, owner, repo] = projectRemote?.split("/") ?? [];
  if (!number || Number(number) <= 0 || host !== "github.com" || !owner || !repo) return null;
  return `https://${host}/${owner}/${repo}/pull/${Number(number)}`;
}

export function useLinkedPullRequestActions(input: { readonly hostId: string; readonly sessionId: string }) {
  const gt = useGT();
  const { hostId, sessionId } = input;
  const row = useSessionRow(solus.sessionList, threadKey(hostId, sessionId));
  const connected = useListened(solus.connections.changes, () => solus.connections.state(hostId)?.readiness === "ready");
  const canEdit = connected && !!row && resourceRoleAtLeast(row.record.role ?? "none", "editor");
  const canStartWatch =
    canEdit &&
    !!row &&
    row.view?.archivedAt == null &&
    (row.view?.settledAt ?? row.state?.settledAt) == null &&
    !row.record.parentSessionId;
  const isWatching = (link: SessionPullRequestLink) => link.watch !== undefined;

  const run = (failureTitle: string, pending: Promise<void>) => {
    void pending.catch((error) => Dialog.alert(failureTitle, error instanceof Error ? error.message : String(error)));
  };

  const promptLink = () => {
    Dialog.prompt({
      title: gt("Link pull request"),
      message: gt("Paste a pull request URL, or enter 123 / #123 for this thread's repository."),
      placeholder: gt("Pull request URL or #42"),
      initialValue: "",
      confirmText: gt("Link", { $context: "verb, confirms linking a pull request" }),
      onConfirm: (reference) => {
        const url = linkedPullRequestUrl(reference, row?.record.projectRemote ?? null);
        if (url === null) {
          Dialog.alert(gt("Couldn't link this pull request"), gt("Use a pull request URL, 123, or #123."));
          return;
        }
        if (!canEdit) return;
        run(gt("Couldn't link this pull request"), solus.threadList.linkPullRequest(hostId, sessionId, url));
      },
    });
  };

  const menuActions = (link: SessionPullRequestLink): MenuAction[] => {
    const open = !link.snapshot || link.snapshot.state === "open";
    const watching = isWatching(link);
    return [
      { id: "copy", title: gt("Copy link"), image: "link" },
      { id: "browser", title: gt("Open in browser"), image: "safari" },
      ...((watching ? canEdit : canStartWatch) && open
        ? [
            {
              id: "watch",
              title: watching ? gt("Stop watching") : gt("Watch for changes"),
              image: watching ? "eye.slash" : "eye",
            },
          ]
        : []),
      ...(canEdit
        ? [
            {
              id: "unlink",
              title: gt("Unlink from thread"),
              image: "xmark",
              attributes: { destructive: true },
            },
          ]
        : []),
    ];
  };

  const onMenuAction = (link: SessionPullRequestLink, action: string) => {
    const target = { repository: link.repository, number: link.number };
    if (action === "copy") void Clipboard.setStringAsync(link.url);
    else if (action === "browser")
      void tryOpenExternalUrl(link.url, "pull-request").then((opened) => {
        if (!opened) Dialog.alert(gt("Unable to open PR"), gt("The pull request could not be opened."));
      });
    else if (action === "watch" && canEdit) {
      const title = gt("Couldn't change watching");
      run(title, solus.threadList.setWatching(hostId, sessionId, target, !isWatching(link)).then((outcome) => {
        const message = watchRefusalMessage(outcome);
        if (message) Dialog.alert(title, message);
      }));
    } else if (action === "unlink" && canEdit)
      run(gt("Couldn't unlink this pull request"), solus.threadList.unlinkPullRequest(hostId, sessionId, target));
  };

  return { canLink: canEdit, promptLink, menuActions, onMenuAction, isWatching };
}

export type LinkedPullRequestActions = ReturnType<typeof useLinkedPullRequestActions>;
