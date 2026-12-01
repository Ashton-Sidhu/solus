import type { HistoryFindHit } from "@solus/contracts/session-history";
import type { Message } from "@solus/contracts/types";
import { SvelteMap } from "svelte/reactivity";
import {
  findConversationMatches,
  indexOfConversationMatch,
  stepConversationMatch,
  type ConversationFindMatch,
  type VisibleMatchCount,
} from "./find";
import { ConversationFindHighlighter } from "./find-highlight";

/**
 * Find in one conversation. Matches are counted from the markdown until a
 * message is on screen; from then on, from what the reader sees there. A match
 * that is not on screen is skipped, so the active match is always one the
 * reader can see.
 */
export class ConversationFind {
  isOpen = $state(false);
  query = $state("");
  active = $state<ConversationFindMatch | null>(null);
  private includeDetached = $state(false);
  private selected = $state<ConversationFindMatch | null>(null);
  private earlier = $state.raw<HistoryFindHit[]>([]);
  private earlierVisibleCounts = new SvelteMap<string, number>();
  readonly highlighter = new ConversationFindHighlighter();
  private readonly visibleCounts = new SvelteMap<string, VisibleMatchCount>();
  private readonly messages: () => Message[];
  private readonly visibleMessages: () => Message[];
  private readonly reveal: (match: ConversationFindMatch, wanted: () => boolean) => Promise<string | null>;
  private navigation = 0;

  readonly matches = $derived.by(() => {
    const earlier = this.earlier.flatMap(({ target, occurrences }, index) => {
      const messageId = `history-find:${index}`;
      return Array.from({ length: this.earlierVisibleCounts.get(messageId) ?? occurrences },
        (_, occurrence) => ({ messageId, occurrence, target }));
    });
    return [...earlier, ...findConversationMatches(this.includeDetached ? this.visibleMessages() : this.messages(), this.query, this.visibleCounts)];
  });
  /** One-based position of the active match; 0 when there is none. */
  readonly position = $derived.by(
    () => indexOfConversationMatch(this.matches, this.selected) + 1,
  );

  constructor(
    messages: () => Message[],
    visibleMessages: () => Message[],
    reveal: (match: ConversationFindMatch, wanted: () => boolean) => Promise<string | null>,
  ) {
    this.messages = messages;
    this.visibleMessages = visibleMessages;
    this.reveal = reveal;
  }

  setQuery(value: string) {
    this.navigation++;
    this.query = value;
    this.active = null;
    this.selected = null;
    this.includeDetached = false;
    this.earlier = [];
    this.earlierVisibleCounts.clear();
    this.visibleCounts.clear();
    return this.navigation;
  }

  isCurrent(revision: number): boolean {
    return revision === this.navigation;
  }

  setEarlier(hits: HistoryFindHit[]) {
    this.earlier = hits;
  }

  show(match: ConversationFindMatch, messageId: string) {
    this.active = { messageId, occurrence: match.occurrence };
  }

  async step(direction: 1 | -1) {
    const navigation = ++this.navigation;
    const wanted = () => this.isCurrent(navigation);
    let target = stepConversationMatch(this.matches, this.messages(), this.selected, direction);
    for (let attempts = this.matches.length; target && attempts > 0; attempts--) {
      const candidates = this.matches;
      this.selected = target;
      const messageId = await this.reveal(target, wanted);
      if (!wanted()) return;
      this.recordVisibleCounts();
      const visible = messageId ? this.highlighter.visibleCounts.get(messageId) : 0;
      if (target.target && visible !== undefined) this.earlierVisibleCounts.set(target.messageId, visible);
      if (messageId && indexOfConversationMatch(this.matches, target) !== -1) return;
      const position = indexOfConversationMatch(candidates, target);
      const next = candidates.at((position + direction) % candidates.length);
      target = next && indexOfConversationMatch(this.matches, next) !== -1 ? next
        : stepConversationMatch(this.matches, this.messages(), target, direction);
    }
    this.active = null;
    this.selected = null;
  }

  /** Search navigation names the message, even when its words are not adjacent. */
  async openAt(messageId: string, query: string): Promise<void> {
    this.isOpen = true;
    const navigation = this.setQuery(query);
    this.includeDetached = true;
    this.selected = { messageId, occurrence: 0 };
    await this.reveal(this.selected, () => this.isCurrent(navigation));
  }

  paint(root: HTMLElement | null) {
    this.highlighter.update(root, this.query, this.active);
    this.recordVisibleCounts();
  }

  close() {
    this.setQuery("");
    this.isOpen = false;
    this.highlighter.clear();
  }

  destroy() {
    this.highlighter.destroy();
  }

  private recordVisibleCounts() {
    if (this.highlighter.visibleCounts.size === 0) return;
    const contentById = new Map(this.visibleMessages().map((message) => [message.id, message.content]));
    for (const [messageId, count] of this.highlighter.visibleCounts) {
      const content = contentById.get(messageId);
      if (content === undefined) continue;
      const known = this.visibleCounts.get(messageId);
      if (known?.content === content && known.count === count) continue;
      this.visibleCounts.set(messageId, { content, count });
    }
  }
}
