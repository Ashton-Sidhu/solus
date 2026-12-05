import { plainSnippet } from "@solus/contracts/search-snippet";
import { isRepositoryKey } from "@solus/contracts/repository-key";
import { isSolusApiId } from "@solus/contracts/uplink";
import type { SessionRecordSearchQuery } from "@solus/contracts/types";
import { historySearchMessageId } from "@solus-mobile/features/conversation/lib/history-search-target";
import {
  MessageId,
  type EnvironmentId,
  ProjectId,
  ThreadId,
  type OrchestrationV2SearchThreadsInput,
  type OrchestrationV2SearchThreadsResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import { fileAccountScope, mobileHost } from "../state/mobile-host";
import { HostOperationError } from "./host-operation-error";

export const hostThreadSearch = Atom.family((key: string) => {
  const [environmentId, input]: [EnvironmentId, OrchestrationV2SearchThreadsInput] = JSON.parse(key);
  return Atom.make((get) => {
    const host = get(mobileHost(environmentId));
    get(fileAccountScope);
    if (!host) return Effect.fail(new HostOperationError({ message: "The host is unavailable." }));
    return Effect.tryPromise({
      try: async (): Promise<OrchestrationV2SearchThreadsResult> => {
        const limit = input.limit ?? 50;
        const scopes: Pick<SessionRecordSearchQuery, "projectRoot" | "repositoryKey">[] =
          input.projectIds === undefined ? [{}]
            : isSolusApiId(environmentId) ? input.projectIds.filter(isRepositoryKey).map(repositoryKey => ({ repositoryKey }))
            : input.projectIds.map(projectRoot => ({ projectRoot }));
        const answers = await Promise.all(scopes.map((scope) =>
          host.api.sessionRecordSearch({ ...scope, query: input.query, limit, ...(input.titlesOnly && { namesOnly: true }) })));
        const ranked = answers.flatMap((answer) => answer.results).sort((a, b) => a.rank - b.rank);
        return {
          matches: ranked.flatMap<OrchestrationV2SearchThreadsResult["matches"][number]>(({ target, snippet, record, ts }) => {
            if (record.parentSessionId || record.delegation || record.view?.archivedAt != null ||
              !target || (target.role !== "user" && target.role !== "assistant")) return [];
            return [{
              threadId: ThreadId.make(record.sessionId),
              projectId: ProjectId.make(record.projectRoot || record.projectPath || "~"),
              source: target.role,
              snippet: plainSnippet(snippet).slice(0, 240),
              messageCreatedAt: ts > 0 ? new Date(ts).toISOString() : null,
              messageId: MessageId.make(historySearchMessageId(target)),
            }];
          }).slice(0, limit),
        };
      },
      catch: HostOperationError.from,
    });
  }).pipe(Atom.setIdleTTL(0));
});
