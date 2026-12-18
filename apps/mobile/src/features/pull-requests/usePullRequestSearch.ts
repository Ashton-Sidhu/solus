import { prSearchUrl } from "@solus/client-core/pr-host-query";
import { projectRepositoryCheckouts } from "@solus/client-core/projects";
import { repositoryKeyOf } from "@solus/contracts/repository-key";
import { resolvePullRequestListScope } from "@solus-mobile/features/workspace/list-preferences";
import { useGT } from "gt-react-native";
import { Keyboard } from "react-native";
import * as Dialog from "../../components/ui/Dialog";
import { nativePullRequestDestination } from "../../lib/pullRequestNavigation";
import { solus } from "../../runtime";
import { folderChoices } from "../layout/workspace/host-stores";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";

export function usePullRequestSearch() {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const workspace = useWorkspaceTabs()!;
  return (query: string) => {
    const parsed = prSearchUrl(query);
    if (!parsed) return false;
    const settings = solus.pullRequestListSettings;
    const scope = resolvePullRequestListScope(settings.current(), solus.registry.hosts().map((host) => host.id));
    const projectId = settings.solusProjectId();
    const ready = scope.hostIds.filter((id) => solus.connections.state(id)?.readiness === "ready");
    const members = projectId
      ? projectRepositoryCheckouts(solus.projects.membersOf(projectId).filter(
          (host) => host.presence === "ready" && ready.includes(host.hostId),
        ))
      : null;
    const hostIds = members ? [...new Set(members.map(({ host }) => host.hostId))] : ready;
    const firstHost = hostIds[0];
    if (!firstHost) {
      Dialog.alert(gt("Unable to open PR"), gt("Connect a host to open this pull request."));
      return false;
    }
    const { baseRepo, number, url } = parsed;
    const repository = repositoryKeyOf(baseRepo);
    const match = hostIds.map((environmentId) =>
      nativePullRequestDestination(
        url,
        { environmentId, projectId: scope.project?.projectPath ?? "" },
        members
          ? members.filter(({ host }) => host.hostId === environmentId)
          : folderChoices.choicesOf(environmentId).map((choice) => choice.folder),
      ),
    ).find((destination) => destination !== null);
    Keyboard.dismiss();
    workspace.dispatch({ type: "query", tab: "pullRequests", query: "" });
    selectDetail({
      name: "PullRequest",
      params: match ?? {
        environmentId: firstHost,
        projectId: repository,
        host: baseRepo.host,
        repository: `${baseRepo.owner}/${baseRepo.repo}`,
        number,
      },
    });
    return true;
  };
}
