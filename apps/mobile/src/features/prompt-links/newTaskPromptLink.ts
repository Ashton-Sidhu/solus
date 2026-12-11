import * as Dialog from "../../components/ui/Dialog";
import {
  StackActions,
  type NavigationState,
  type PartialState,
  type StackActionType,
} from "@react-navigation/native";
import { HOME_FOLDER_PATH } from "@solus-mobile/features/workspace/folder-choices";
import { settle } from "@solus-mobile/lib/settle";
import type {
  LinkedPrompt,
  PromptLinkPullRequest,
  PromptLinkRepository,
} from "@solus-mobile/lib/shared/promptLinks";
import { parseNewThreadLink } from "@solus-mobile/lib/shared/promptLinksCopy";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { findLinkedRoute, findStackRoute, updateLinkedRoute } from "../../lib/appLinking";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { solus } from "../../runtime";
import {
  createNewTaskDraft,
  setComposerDraftText,
  updateComposerDraftSettings,
} from "../threads/composer-drafts";
import { folderChoices, hostRows } from "../layout/workspace/host-stores";
import { applyLinkedPromptToThreadDraft, showPromptLinkNotice } from "./prompt-link-actions";
import {
  areHostsSettled,
  findPromptLinkFolders,
  findPromptLinkPullRequestSession,
  latestSessionHostIds,
  promptLinkNotice,
  promptLinkRepositoryName,
  promptLinkScratchEnvironmentId,
  promptLinkSearchFromParams,
  stepPendingPromptLink,
  withoutPromptLinkParams,
} from "./prompt-link-model";

const NEW_TASK_ROUTE = "NewTaskProject";
const NEW_TASK_ROUTES = [NEW_TASK_ROUTE];

type LinkedDraftRequest = {
  readonly prompt: LinkedPrompt | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly pullRequest: PromptLinkPullRequest | null;
};

type DraftFolder = {
  readonly hostId: string;
  readonly path: string;
  readonly title: string;
};

function hostsSettled(): boolean {
  return areHostsSettled({
    isRegistryReady:
      solus.registry.listState() === "ready" && solus.registry.directoryState() === "ready",
    hosts: hostRows.rows(),
    sessionListOf: (hostId) => solus.threads.stateOf(hostId),
  });
}

function subscribeHosts(listener: () => void): () => void {
  const stops = [
    solus.registry.changes.subscribe(listener),
    hostRows.changes.subscribe(listener),
    solus.threads.changes.subscribe(listener),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

let pendingLink: string | null = null;
let stopWaitingForHosts: (() => void) | null = null;

export function takeNewTaskPromptLink(
  state: PartialState<NavigationState> | undefined,
): PartialState<NavigationState> | undefined {
  const route = findLinkedRoute(state, NEW_TASK_ROUTES);
  const search = promptLinkSearchFromParams(
    route?.params as Readonly<Record<string, unknown>> | undefined,
  );
  if (search === null) return state;
  pendingLink = search;
  return updateLinkedRoute(state, NEW_TASK_ROUTES, (linked) => ({
    ...linked,
    params: withoutPromptLinkParams(linked.params),
  }));
}

export function resolvePendingNewTaskPromptLink(state: NavigationState | undefined): void {
  if (pendingLink === null) return;
  const step = stepPendingPromptLink(pendingLink, {
    screenOnStack: findStackRoute(state, NEW_TASK_ROUTE)?.focused === true,
    ready: hostsSettled(),
  });
  if (step.pending === null) dropPendingLink();
  else pendingLink = step.pending;
  if (step.resolve !== null) resolveLink(step.resolve);
  else if (step.pending !== null) {
    stopWaitingForHosts ??= subscribeHosts(() => {
      if (hostsSettled()) resolvePendingNewTaskPromptLink(rootNavigationRef.getRootState());
    });
  }
}

function dropPendingLink(): void {
  pendingLink = null;
  stopWaitingForHosts?.();
  stopWaitingForHosts = null;
}

function dispatchFromNewTask(action: StackActionType): void {
  const root = rootNavigationRef.getRootState();
  const screen = findStackRoute(root, NEW_TASK_ROUTE);
  const target = screen?.navigatorKey ?? root?.key;
  rootNavigationRef.dispatch({
    ...action,
    ...(target ? { target } : {}),
    ...(screen ? { source: screen.routeKey } : {}),
  });
}

async function pullRequestBranch(
  folder: DraftFolder,
  pullRequest: PromptLinkPullRequest,
): Promise<{ readonly branch: string; readonly url: string } | null> {
  const connection = solus.connections.connection(folder.hostId);
  if (!connection) return null;
  const result = await settle(async () => {
    const repo = await solus.pullRequests.repository(folder.hostId, folder.path, connection);
    return connection.api.prGetOverview(
      { repo, number: pullRequest.number },
      { includeCommits: false },
    );
  });
  if (!result.ok) return null;
  const { baseRepo, headRef, url } = result.value.pullRequest;
  const isSameRepository =
    `${baseRepo.owner}/${baseRepo.repo}`.toLowerCase() ===
    promptLinkRepositoryName(pullRequest).toLowerCase();
  return isSameRepository ? { branch: headRef, url } : null;
}

function openSession(
  session: { readonly hostId: string; readonly sessionId: string },
  prompt: LinkedDraftRequest["prompt"],
) {
  dispatchFromNewTask(
    StackActions.replace("Thread", {
      environmentId: session.hostId,
      threadId: session.sessionId,
    }),
  );
  if (prompt) {
    void applyLinkedPromptToThreadDraft(
      scopedThreadKey(session.hostId, session.sessionId),
      prompt,
      promptLinkNotice({ hiddenCharacters: prompt.hiddenCharacters }),
    );
  }
}

async function openFolderDraft(folder: DraftFolder, request: LinkedDraftRequest) {
  try {
  } catch {
    Dialog.alert(
      m(msg("Could not open link")),
      m(msg("Drafts could not be loaded, so the prompt was not added.")),
    );
    return;
  }
  const draftKey = createNewTaskDraft({
    environmentId: folder.hostId,
    projectId: folder.path,
  });
  let pullRequestUnavailable: number | null = null;
  if (request.pullRequest) {
    const head = await pullRequestBranch(folder, request.pullRequest);
    if (head) {
      updateComposerDraftSettings(draftKey, {
        workspaceSelection: {
          mode: "worktree",
          branch: head.branch,
          worktreePath: null,
          startFromOrigin: false,
          pullRequestReference: head.url,
        },
      });
    } else {
      pullRequestUnavailable = request.pullRequest.number;
    }
  }
  if (request.prompt) setComposerDraftText(draftKey, request.prompt.text);
  const modelUnavailable = request.provider !== null;
  dispatchFromNewTask(
    StackActions.push("Thread", {
      draft: {
        draftId: draftKey,
        title: request.pullRequest
          ? m(msg("PR #{number}", { number: request.pullRequest.number }))
          : folder.title,
      },
    }),
  );
  if (request.prompt || pullRequestUnavailable !== null || modelUnavailable) {
    showPromptLinkNotice(
      promptLinkNotice({
        hiddenCharacters: request.prompt?.hiddenCharacters ?? 0,
        modelUnavailable,
        pullRequestUnavailable,
      }),
    );
  }
}

async function openHomeFolderDraft(request: LinkedDraftRequest) {
  const hostId = promptLinkScratchEnvironmentId(
    latestSessionHostIds(solus.sessionList.rows()),
    hostRows
      .rows()
      .filter((host) => host.readiness === "ready")
      .map((host) => host.hostId),
  );
  if (hostId === null) {
    Dialog.alert(
      m(msg("Could not start without a project")),
      m(msg("No connected environment offers threads without a project.")),
    );
    return;
  }
  const home = folderChoices.choice(hostId, HOME_FOLDER_PATH);
  await openFolderDraft(
    { hostId, path: HOME_FOLDER_PATH, title: home?.folder.folderName ?? "Home folder" },
    { ...request, pullRequest: null },
  );
}

function cloneRepository(repository: PromptLinkRepository, request: LinkedDraftRequest) {
  const hostId = solus.threads.folders()[0]?.hostId ?? hostRows.rows()[0]?.hostId ?? null;
  if (hostId === null) {
    Dialog.alert(m(msg("Could not clone")), m(msg("Connect an environment first.")));
    return;
  }
  const name = promptLinkRepositoryName(repository);
  dispatchFromNewTask(
    StackActions.push("AddProjectDestination", {
      environmentId: hostId,
      remoteUrl: `https://github.com/${name}.git`,
      repositoryTitle: name,
      repositoryName: repository.name,
    }),
  );
  if (!request.prompt) return;
  showPromptLinkNotice(
    [
      promptLinkNotice({ hiddenCharacters: request.prompt.hiddenCharacters }),
      m(msg("Open the link again after the clone to get the prompt.")),
    ].join("\n\n"),
  );
}

function resolveLink(linkSearch: string) {
  const sessions = solus.sessionList.rows();
  const parsed = parseNewThreadLink(linkSearch, m);
  if (!parsed.ok) {
    Dialog.alert(m(msg("Could not open link")), parsed.error);
    return;
  }
  const link = parsed.value;
  const request: LinkedDraftRequest =
    link.kind === "new"
      ? { prompt: link.prompt, provider: link.provider, model: link.model, pullRequest: null }
      : { prompt: link.prompt, provider: null, model: null, pullRequest: link.pullRequest };

  if (link.kind === "pull-request") {
    const session = findPromptLinkPullRequestSession(sessions, link.pullRequest);
    if (session) {
      openSession(session, link.prompt);
      return;
    }
  }

  const repository = link.kind === "new" ? link.repository : link.pullRequest;
  if (repository === null) {
    void openHomeFolderDraft(request);
    return;
  }
  const folder = findPromptLinkFolders(solus.threads.folders(), repository, sessions)[0];
  if (folder) {
    void openFolderDraft(
      { hostId: folder.hostId, path: folder.folder.path, title: folder.folder.folderName },
      request,
    );
    return;
  }
  Dialog.alert(
    m(msg("You don't have {repository}", { repository: promptLinkRepositoryName(repository) })),
    undefined,
    [
      { text: m(msg("Cancel")), style: "cancel" },
      ...(request.prompt
        ? [{ text: m(msg("Use without project")), onPress: () => void openHomeFolderDraft(request) }]
        : []),
      {
        text: m(msg("Clone", { $context: "verb, clones the repository" })),
        onPress: () => cloneRepository(repository, request),
      },
    ],
  );
}
