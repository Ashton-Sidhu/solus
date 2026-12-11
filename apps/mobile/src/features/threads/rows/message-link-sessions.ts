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

function linkIds(threadId: string): readonly string[] {
  try {
    const decoded = decodeURIComponent(threadId);
    return decoded === threadId ? [threadId] : [threadId, decoded];
  } catch {
    return [threadId];
  }
}

export function resolveSessionLink(
  link: { readonly environmentId: string | null; readonly threadId: string },
  messageHostId: string,
  directory: SessionDirectory,
): SessionLinkRef {
  const hostId = link.environmentId ?? messageHostId;
  const ids = linkIds(link.threadId);
  const known = ids.find((id) => directory.thread(hostId, id) !== null);
  if (known !== undefined) return { environmentId: hostId, threadId: known };
  if (link.environmentId === null) {
    for (const id of ids) {
      const matches = directory.threads().filter((thread) => thread.record.sessionId === id);
      if (matches.length === 1) return { environmentId: matches[0]!.hostId, threadId: id };
      if (matches.length > 1) break;
    }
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
