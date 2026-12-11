import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useNavigateToPullRequest } from "../../native/useOpenPullRequest";
import type { SessionPullRequestMark } from "./session-pull-requests";

function linkedPullRequests(row: SessionRow) {
  return row.pullRequests.flatMap((link) => {
    if (link.missing) return [];
    const [host, owner, repo] = link.repository.split("/");
    return host && owner && repo
      ? [{ url: link.url, host, repository: `${owner}/${repo}`, number: link.number }]
      : [];
  });
}

export function useOpenSessionPullRequests() {
  const gt = useGT();
  const navigation = useNavigation();
  const navigateToPullRequest = useNavigateToPullRequest();
  return (row: SessionRow, mark: SessionPullRequestMark) => {
    if (mark.others > 0) {
      navigation.navigate("ThreadPullRequests", {
        environmentId: row.hostId,
        threadId: row.sessionId,
      });
      return;
    }
    void navigateToPullRequest(mark.url, {
      environmentId: row.hostId,
      projectId: row.placement.folderPath,
      pullRequests: linkedPullRequests(row),
    }).then((opened) => {
      if (!opened)
        Dialog.alert(
          gt(
            "{term, select, mr {Unable to open MR} cr {Unable to open change request} other {Unable to open PR}}",
            { term: "pr" },
          ),
          gt(
            "{term, select, mr {The merge request could not be opened.} cr {The change request could not be opened.} other {The pull request could not be opened.}}",
            { term: "pr" },
          ),
        );
    });
  };
}
