import { isWaitingForHost, type HostReadiness } from "@solus/client-core/host-readiness";
import type { HostThreadsState } from "@solus-mobile/features/threads/thread-directory";
import type { PromptLinkPullRequest, PromptLinkRepository } from "@solus-mobile/lib/shared/promptLinks";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

const PROMPT_LINK_PARAM_KEYS = ["prompt", "repo", "pr", "provider", "model"] as const;
const PROMPT_LINK_REPOSITORY_HOSTS = ["github.com", "git.cafe", "staging.git.cafe"];

type RouteParams = Readonly<Record<string, unknown>> | undefined;

export function promptLinkSearchFromParams(
  params: RouteParams,
  keys: ReadonlyArray<string> = PROMPT_LINK_PARAM_KEYS,
): string | null {
  const search = new URLSearchParams();
  for (const key of keys) {
    const raw = params?.[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value === "string") search.set(key, value);
  }
  return search.size > 0 ? search.toString() : null;
}

export function withoutPromptLinkParams(params: object | undefined): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(params ?? {}).filter(
      ([key]) => !(PROMPT_LINK_PARAM_KEYS as ReadonlyArray<string>).includes(key),
    ),
  );
}

export function promptLinkNotice(
  input: {
    readonly hiddenCharacters: number;
    readonly modelUnavailable?: boolean;
    readonly pullRequestUnavailable?: number | null;
  },
  resolve: MessageResolver = m,
): string {
  return [
    input.hiddenCharacters > 0
      ? resolve(
          msg(
            "This prompt had hidden characters, it may be malicious. They were removed. Read it before you send.",
          ),
        )
      : resolve(msg("This prompt came from a link. Read it before you send.")),
    input.modelUnavailable
      ? resolve(msg("The requested model is not available, so your default is used."))
      : null,
    input.pullRequestUnavailable != null
      ? resolve(
          msg(
            "Pull request #{number} could not be loaded, so this task starts from your default branch.",
            { number: input.pullRequestUnavailable },
          ),
        )
      : null,
  ]
    .filter((line) => line !== null)
    .join("\n\n");
}

export function linkedThreadDraftAction(currentText: string, prompt: string) {
  if (currentText.trim().length === 0) return "fill" as const;
  return currentText === prompt ? ("keep" as const) : ("ask" as const);
}

export function promptLinkScratchEnvironmentId<Id extends string>(
  environmentIdsMostRecentFirst: ReadonlyArray<Id>,
  scratchEnvironmentIds: ReadonlyArray<Id>,
): Id | null {
  return (
    environmentIdsMostRecentFirst.find((id) => scratchEnvironmentIds.includes(id)) ??
    scratchEnvironmentIds[0] ??
    null
  );
}

interface PromptLinkSession {
  readonly hostId: string;
  readonly record: { readonly lastActivityAt: number };
}

export function latestSessionHostIds(sessions: ReadonlyArray<PromptLinkSession>): string[] {
  const latest = new Map<string, number>();
  for (const session of sessions) {
    if (session.record.lastActivityAt > (latest.get(session.hostId) ?? 0)) {
      latest.set(session.hostId, session.record.lastActivityAt);
    }
  }
  return Array.from(latest.keys()).sort(
    (left, right) => (latest.get(right) ?? 0) - (latest.get(left) ?? 0),
  );
}

export function findPromptLinkFolders<
  Folder extends {
    readonly hostId: string;
    readonly folder: { readonly path: string; readonly repositoryKey: string | null };
  },
>(
  folders: ReadonlyArray<Folder>,
  repository: PromptLinkRepository,
  sessions: ReadonlyArray<PromptLinkSession & { readonly placement: { readonly folderPath: string } }>,
): Folder[] {
  const path = `${repository.owner}/${repository.name}`.toLowerCase();
  const keys = new Set(PROMPT_LINK_REPOSITORY_HOSTS.map((host) => `${host}/${path}`));
  const activity = new Map<string, number>();
  for (const session of sessions) {
    const key = `${session.hostId}\u0000${session.placement.folderPath}`;
    if (session.record.lastActivityAt > (activity.get(key) ?? 0)) {
      activity.set(key, session.record.lastActivityAt);
    }
  }
  const activityOf = (folder: Folder) =>
    activity.get(`${folder.hostId}\u0000${folder.folder.path}`) ?? 0;
  return folders
    .filter(
      (folder) =>
        folder.folder.repositoryKey !== null &&
        keys.has(folder.folder.repositoryKey.toLowerCase()),
    )
    .sort((left, right) => activityOf(right) - activityOf(left));
}

export function findPromptLinkPullRequestSession<
  Session extends PromptLinkSession & {
    readonly pullRequests: ReadonlyArray<{
      readonly repository: string;
      readonly number: number;
      readonly missing?: boolean;
    }>;
  },
>(sessions: ReadonlyArray<Session>, pullRequest: PromptLinkPullRequest): Session | undefined {
  const repository = `github.com/${pullRequest.owner}/${pullRequest.name}`.toLowerCase();
  let latest: Session | undefined;
  for (const session of sessions) {
    if (latest !== undefined && session.record.lastActivityAt <= latest.record.lastActivityAt) {
      continue;
    }
    const isLinked = session.pullRequests.some(
      (link) =>
        link.missing !== true &&
        link.number === pullRequest.number &&
        link.repository.toLowerCase() === repository,
    );
    if (isLinked) latest = session;
  }
  return latest;
}

function isWaitingForSessionList(state: HostThreadsState): boolean {
  return (
    state.kind === "idle" ||
    state.kind === "loading" ||
    (state.kind === "loaded" && state.value.indexing && state.value.threads.length === 0)
  );
}

export function areHostsSettled(input: {
  readonly isRegistryReady: boolean;
  readonly hosts: ReadonlyArray<{ readonly hostId: string; readonly readiness: HostReadiness }>;
  readonly sessionListOf: (hostId: string) => HostThreadsState;
}): boolean {
  return (
    input.isRegistryReady &&
    input.hosts.every(
      (host) =>
        !isWaitingForHost(host.readiness) &&
        (host.readiness !== "ready" || !isWaitingForSessionList(input.sessionListOf(host.hostId))),
    )
  );
}

export const promptLinkRepositoryName = (repository: PromptLinkRepository) =>
  `${repository.owner}/${repository.name}`;

export function stepPendingPromptLink<Link>(
  link: Link,
  input: { readonly screenOnStack: boolean; readonly ready: boolean },
): { readonly pending: Link | null; readonly resolve: Link | null } {
  if (!input.screenOnStack) return { pending: null, resolve: null };
  if (input.ready) return { pending: null, resolve: link };
  return { pending: link, resolve: null };
}
