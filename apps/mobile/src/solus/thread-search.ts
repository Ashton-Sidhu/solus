import { plainSnippet } from "@solus/contracts/search-snippet";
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

/** Supply Solus host results to T3's existing multi-host search and selection. */
export const hostThreadSearch = Atom.family((key: string) => {
  const [environmentId, input]: [EnvironmentId, OrchestrationV2SearchThreadsInput] = JSON.parse(key);
  return Atom.make((get) => {
    const host = get(mobileHost(environmentId));
    get(fileAccountScope);
    if (!host) return Effect.fail(new HostOperationError({ message: "The host is unavailable." }));
    return Effect.tryPromise({
      try: async (): Promise<OrchestrationV2SearchThreadsResult> => {
        const answer = await host.api.sessionRecordSearch({ query: input.query, limit: input.limit ?? 50 });
        return {
          matches: answer.results.flatMap(({ target, snippet, record, ts }) => {
            if (!target || (target.role !== "user" && target.role !== "assistant")) return [];
            return [{
              threadId: ThreadId.make(record.sessionId),
              projectId: ProjectId.make(record.projectRoot || record.projectPath || "~"),
              source: target.role,
              snippet: plainSnippet(snippet).slice(0, 240),
              messageCreatedAt: ts > 0 ? new Date(ts).toISOString() : null,
              messageId: MessageId.make(historySearchMessageId(target)),
            }];
          }),
        };
      },
      catch: HostOperationError.from,
    });
  }).pipe(Atom.setIdleTTL(0));
});
