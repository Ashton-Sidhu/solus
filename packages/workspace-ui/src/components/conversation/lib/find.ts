import { foldHistoryFindText } from "@solus/contracts/session-history";
import type { SessionSearchTarget } from "@solus/contracts/session-search";
import type { Message } from "@solus/contracts/types";
import { isAgentNotice } from "../../../contexts/workspace/session.utils";
import { answeredQuestionText } from "./answered-question";
import { answerKind } from "./turns";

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

export function answeredQuestionDisclosureKey(messageId: string): string {
  return `question:${messageId}`;
}

export function isSearchableConversationMessage(message: Message): boolean {
  if (answerKind(message) === "question") return true;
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

function conversationFindText(message: Message): string {
  return answerKind(message) === "question" ? answeredQuestionText(message) : message.content;
}

export interface MessageMatches {
  messageId: string;
  count: number;
  target?: SessionSearchTarget;
}

export function messageMatchCount(message: Message, needle: string, visible?: VisibleMatchCount): number {
  if (!needle || !isSearchableConversationMessage(message)) return 0;
  return visible?.content === message.content
    ? visible.count
    : countOccurrences(foldConversationFindText(conversationFindText(message)), needle);
}

export function indexOfConversationMatch(
  groups: MessageMatches[],
  match: ConversationFindMatch | null,
): number {
  if (!match) return -1;
  let position = 0;
  for (const group of groups) {
    if (group.messageId === match.messageId) {
      return match.occurrence < group.count ? position + match.occurrence : -1;
    }
    position += group.count;
  }
  return -1;
}

export function stepConversationMatch(
  groups: MessageMatches[],
  messages: Message[],
  from: ConversationFindMatch | null,
  direction: 1 | -1,
  skipMessage = false,
): ConversationFindMatch | undefined {
  if (groups.length === 0) return undefined;
  let next = direction === 1 ? 0 : groups.length - 1;
  if (from) {
    const index = groups.findIndex((group) => group.messageId === from.messageId);
    if (index !== -1) {
      if (!skipMessage) {
        const count = groups[index].count;
        const occurrence = direction === 1 ? from.occurrence + 1 : Math.min(from.occurrence, count) - 1;
        if (occurrence >= 0 && occurrence < count) return { ...from, occurrence };
      }
      next = (index + direction + groups.length) % groups.length;
    } else {
      const order = new Map(messages.map((message, i) => [message.id, i]));
      const position = order.get(from.messageId) ?? -1;
      const after = groups.findIndex((group) => (order.get(group.messageId) ?? -1) > position);
      const insertion = after === -1 ? groups.length : after;
      next = (insertion + (direction === 1 ? 0 : -1) + groups.length) % groups.length;
    }
  }
  const { messageId, count, target } = groups[next];
  return { messageId, occurrence: direction === 1 ? 0 : count - 1, target };
}
