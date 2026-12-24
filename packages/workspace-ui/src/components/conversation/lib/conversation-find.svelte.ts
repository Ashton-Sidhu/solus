import type { HistoryFindHit } from "@solus/contracts/session-history";
import type { Message } from "@solus/contracts/types";
import { SvelteMap } from "svelte/reactivity";
import {
  foldConversationFindText,
  messageMatchCount,
  indexOfConversationMatch,
  stepConversationMatch,
  type ConversationFindMatch,
  type MessageMatches,
  type VisibleMatchCount,
} from "./find";
import { changesMessageContent, ConversationFindHighlighter, onFindableVisualChange } from "./find-highlight";

export class ConversationFind {
  isOpen = $state(false);
  query = $state("");
  private active: ConversationFindMatch | null = null;
  private includeDetached = $state(false);
  private selected = $state<ConversationFindMatch | null>(null);
  private earlier = $state.raw<HistoryFindHit[]>([]);
  private earlierVisibleCounts = new SvelteMap<string, number>();
  private readonly highlighter = new ConversationFindHighlighter();
  private paintFrame = 0;
  private readonly visibleCounts = new SvelteMap<string, VisibleMatchCount>();
  private readonly messages: () => Message[];
  private readonly visibleMessages: () => Message[];
  private readonly reveal: (match: ConversationFindMatch, wanted: () => boolean) => Promise<string | null>;
  private navigation = 0;

  private readonly messagesById = $derived.by(() => {
    const byId = new Map<string, Message>();
    for (const message of this.visibleMessages()) byId.set(message.id, message);
    return byId;
  });

  private readonly earlierMatches = $derived.by(() => {
    const groups: MessageMatches[] = [];
    for (const [index, hit] of this.earlier.entries()) {
      const messageId = `history-find:${index}`;
      const count = this.earlierVisibleCounts.get(messageId) ?? hit.occurrences;
      if (count) groups.push({ messageId, count, target: hit.target });
    }
    return groups;
  });

  private readonly needle = $derived(foldConversationFindText(this.query.trim()));
  private readonly searchable = $derived.by(() => this.includeDetached ? this.visibleMessages() : this.messages());
  private readonly lastMessage = $derived(this.searchable.at(-1));
  private readonly lastCount = $derived.by(() => {
    const message = this.lastMessage;
    return message ? messageMatchCount(message, this.needle, this.visibleCounts.get(message.id)) : 0;
  });

  private readonly previousMatches = $derived.by(() => {
    if (!this.needle) return this.earlierMatches;
    const matches = this.earlierMatches.slice();
    const messages = this.searchable;
    for (let i = 0; i < messages.length - 1; i++) {
      const message = messages[i];
      const count = messageMatchCount(message, this.needle, this.visibleCounts.get(message.id));
      if (count) matches.push({ messageId: message.id, count });
    }
    return matches;
  });
  readonly matches = $derived(this.lastCount && this.lastMessage
    ? this.previousMatches.concat({ messageId: this.lastMessage.id, count: this.lastCount })
    : this.previousMatches);
  private readonly previousTotal = $derived(this.previousMatches.reduce((sum, group) => sum + group.count, 0));
  readonly total = $derived(this.previousTotal + this.lastCount);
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

  async step(direction: 1 | -1) {
    const navigation = ++this.navigation;
    const wanted = () => this.isCurrent(navigation);
    let target = stepConversationMatch(this.matches, this.messages(), this.selected, direction);
    for (let attempts = this.matches.length + 1; target && attempts > 0; attempts--) {
      const candidates = this.matches;
      this.selected = target;
      const messageId = await this.reveal(target, wanted);
      if (!wanted()) return;
      const visible = messageId ? this.highlighter.visibleCounts.get(messageId) : 0;
      if (target.target && visible !== undefined) this.earlierVisibleCounts.set(target.messageId, visible);
      if (messageId && indexOfConversationMatch(this.matches, target) !== -1) return;
      const skipMessage = !messageId || visible === 0;
      const next = stepConversationMatch(skipMessage ? candidates : this.matches, this.messages(), target, direction, skipMessage);
      target = next && indexOfConversationMatch(this.matches, next) !== -1 ? next
        : stepConversationMatch(this.matches, this.messages(), target, direction);
    }
    this.active = null;
    this.selected = null;
  }

  async openAt(messageId: string, query: string): Promise<void> {
    this.isOpen = true;
    const navigation = this.setQuery(query);
    this.includeDetached = true;
    this.selected = { messageId, occurrence: 0 };
    await this.reveal(this.selected, () => this.isCurrent(navigation));
  }

  observe(root: HTMLElement): () => void {
    const schedule = () => {
      if (!this.paintFrame) this.paintFrame = requestAnimationFrame(() => this.paint(root));
    };
    const observer = new MutationObserver((changes) => {
      if (!this.paintFrame && changes.some(changesMessageContent)) schedule();
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    const stopVisuals = onFindableVisualChange(schedule);
    schedule();
    return () => {
      observer.disconnect();
      stopVisuals();
      cancelAnimationFrame(this.paintFrame);
      this.paintFrame = 0;
      this.highlighter.clear();
    };
  }

  paint(root: HTMLElement | null, active = this.active): Range | HTMLElement | null {
    this.active = active;
    cancelAnimationFrame(this.paintFrame);
    this.paintFrame = 0;
    const range = this.highlighter.update(root, this.query, this.active);
    this.recordVisibleCounts();
    return range;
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
    for (const [messageId, count] of this.highlighter.visibleCounts) {
      const content = this.messagesById.get(messageId)?.content;
      if (content === undefined) continue;
      const known = this.visibleCounts.get(messageId);
      if (known) {
        known.content = content;
        known.count = count;
      } else {
        const visible = $state({ content, count });
        this.visibleCounts.set(messageId, visible);
      }
    }
  }
}
