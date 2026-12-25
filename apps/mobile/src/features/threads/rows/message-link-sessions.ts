import { commandText, isCommandTool } from "@solus/contracts/session-feed-item";
import type { TranscriptModel } from "@solus-mobile/features/conversation/lib/transcript-model";
import type { ThreadDirectory } from "@solus-mobile/features/threads/thread-directory";
import { parseToolInput } from "@solus-mobile/features/threads/thread-work-log-presentation";
import { agentWorkingDirectories } from "@solus-mobile/lib/client/workspaceBasenameLookup";

type SessionDirectory = Pick<ThreadDirectory, "thread" | "threads">;

interface SessionLinkRef {
  readonly environmentId: string;
  readonly threadId: string;
}

export function resolveSessionLink(
  link: { readonly environmentId: string | null; readonly threadId: string },
  messageHostId: string,
  directory: SessionDirectory,
): SessionLinkRef {
  const hostId = link.environmentId ?? messageHostId;
  if (link.environmentId === null && directory.thread(hostId, link.threadId) === null) {
    const matches = directory.threads().filter((thread) => thread.record.sessionId === link.threadId);
    if (matches.length === 1) return { environmentId: matches[0]!.hostId, threadId: link.threadId };
  }
  return { environmentId: hostId, threadId: link.threadId };
}

export function sessionLinkTitle(ref: SessionLinkRef, directory: SessionDirectory): string | null {
  const record = directory.thread(ref.environmentId, ref.threadId)?.record;
  return record ? record.customTitle || record.title || null : null;
}

export function agentWorkingDirectoriesOf(
  model: Pick<TranscriptModel, "order" | "items"> | null,
  source: { readonly sessionId: string; readonly itemId: string },
): ReadonlyArray<string> {
  if (!model) return [];
  const items = model.order.flatMap((id) => {
    const item = model.items.get(id);
    if (!item) return [];
    const command =
      item.kind === "tool" && isCommandTool(item.toolName) ? commandText(parseToolInput(item.input)) : null;
    return [{
      sourceThreadId: source.sessionId,
      sourceItemId: id,
      item: command ? { type: "command_execution", input: command } : { type: item.kind },
    }];
  });
  return agentWorkingDirectories(items, { sourceThreadId: source.sessionId, sourceItemId: source.itemId });
}
