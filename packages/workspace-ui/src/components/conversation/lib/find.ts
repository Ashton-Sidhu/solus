import { foldHistoryFindText } from "@solus/contracts/session-history";
import type { SessionSearchTarget } from "@solus/contracts/session-search";
import type { Message } from "@solus/contracts/types";
import { isAgentNotice } from "../../../contexts/workspace/session.utils";

export interface ConversationFindMatch {
  messageId: string;
  occurrence: number;
  target?: SessionSearchTarget;
}

export const CONVERSATION_BREADCRUMB_OFFSET = 58;

export const foldConversationFindText = foldHistoryFindText;

export function conversationFindTopInset(hasFloatingBreadcrumb: boolean): number {
  return 8 + (hasFloatingBreadcrumb ? CONVERSATION_BREADCRUMB_OFFSET : 0);
}

export function isSearchableConversationMessage(message: Message): boolean {
  if (isAgentNotice(message.content)) return false;
  if (message.role === "user") return true;
  if (message.role !== "assistant") return false;
  return !(
    message.workRef ||
    message.artifact ||
    message.automationRef ||
    message.taskRef ||
    message.agentConversationRef
  );
}

export interface VisibleMatchCount {
  content: string;
  count: number;
}

function countOccurrences(content: string, needle: string): number {
  let count = 0;
  let start = content.indexOf(needle);
  while (start !== -1) {
    count++;
    start = content.indexOf(needle, start + needle.length);
  }
  return count;
}

export function findConversationMatches(
  messages: Message[],
  query: string,
  visibleCounts: ReadonlyMap<string, VisibleMatchCount> = new Map(),
): ConversationFindMatch[] {
  const needle = foldConversationFindText(query.trim());
  if (!needle) return [];

  const matches: ConversationFindMatch[] = [];
  for (const message of messages) {
    if (!isSearchableConversationMessage(message)) continue;
    const visible = visibleCounts.get(message.id);
    const count =
      visible?.content === message.content
        ? visible.count
        : countOccurrences(foldConversationFindText(message.content), needle);
    for (let occurrence = 0; occurrence < count; occurrence++) {
      matches.push({ messageId: message.id, occurrence });
    }
  }
  return matches;
}

export function indexOfConversationMatch(
  matches: ConversationFindMatch[],
  match: ConversationFindMatch | null,
): number {
  if (!match) return -1;
  return matches.findIndex(
    (candidate) =>
      candidate.messageId === match.messageId &&
      candidate.occurrence === match.occurrence,
  );
}

export function stepConversationMatch(
  matches: ConversationFindMatch[],
  messages: Message[],
  from: ConversationFindMatch | null,
  direction: 1 | -1,
): ConversationFindMatch | undefined {
  if (matches.length === 0) return undefined;
  if (!from) return direction === 1 ? matches[0] : matches.at(-1);
  const index = indexOfConversationMatch(matches, from);
  if (index !== -1) return matches.at((index + direction) % matches.length);

  const order = new Map(messages.map((message, i) => [message.id, i]));
  const position = (match: ConversationFindMatch) => order.get(match.messageId) ?? -1;
  let after = matches.findIndex(
    (match) =>
      position(match) > position(from) ||
      (match.messageId === from.messageId && match.occurrence > from.occurrence),
  );
  if (after === -1) after = matches.length;
  return direction === 1 ? matches[after % matches.length] : matches.at(after - 1);
}
