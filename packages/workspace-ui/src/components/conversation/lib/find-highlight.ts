import { onEveryDocument } from "../../../lib/owner-window";
import { foldConversationFindText, type ConversationFindMatch } from "./find";

const MESSAGE_CONTENT = "[data-conversation-message-content][data-conversation-message-id]";
const ALL_HIGHLIGHT = "solus-conversation-find";
const ACTIVE_HIGHLIGHT = "solus-conversation-find-active";

const isSupported =
  globalThis.CSS !== undefined &&
  "highlights" in globalThis.CSS &&
  globalThis.Highlight !== undefined &&
  globalThis.Range !== undefined;

let allHighlight: Highlight | null = null;
let activeHighlight: Highlight | null = null;
let highlightStyle: HTMLStyleElement | null = null;
let unregister: (() => void) | null = null;
const highlighters = new Set<ConversationFindHighlighter>();

function ensureRegistered() {
  if (!isSupported || allHighlight) return;
  highlightStyle = document.createElement("style");
  highlightStyle.textContent = `
    ::highlight(${ALL_HIGHLIGHT}) {
      background-color: var(--solus-diff-find-bg);
      color: var(--solus-diff-find-text);
    }
    ::highlight(${ACTIVE_HIGHLIGHT}) {
      background-color: var(--solus-diff-find-active-bg);
      color: var(--solus-diff-find-active-text);
    }
  `;
  document.head.append(highlightStyle);
  const all = new Highlight();
  const active = new Highlight();
  allHighlight = all;
  activeHighlight = active;
  unregister = onEveryDocument(({ defaultView }) => {
    const highlights = (defaultView ?? window).CSS.highlights;
    highlights.set(ALL_HIGHLIGHT, all);
    highlights.set(ACTIVE_HIGHLIGHT, active);
    return () => {
      highlights.delete(ALL_HIGHLIGHT);
      highlights.delete(ACTIVE_HIGHLIGHT);
    };
  });
}

function releaseIfUnused() {
  if (!isSupported || highlighters.size > 0) return;
  allHighlight?.clear();
  activeHighlight?.clear();
  unregister?.();
  unregister = null;
  highlightStyle?.remove();
  highlightStyle = null;
  allHighlight = null;
  activeHighlight = null;
}

export function changesMessageContent(change: MutationRecord): boolean {
  const target = change.target instanceof Element ? change.target : change.target.parentElement;
  if (target?.closest(MESSAGE_CONTENT)) return true;
  for (const nodes of [change.addedNodes, change.removedNodes]) {
    for (const node of nodes) {
      if (node instanceof Element && (node.matches(MESSAGE_CONTENT) || node.querySelector(MESSAGE_CONTENT))) return true;
    }
  }
  return false;
}

function searchableTextNodes(root: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      const excluded = parent?.closest(
        ".solus-token__copy-only, [data-solus-ui], [aria-hidden='true']",
      );
      if (
        !(node instanceof Text) || !node.data ||
        (excluded && root.contains(excluded)) ||
        (parent?.closest("button") && !parent.closest(".solus-token"))
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let node = walker.nextNode();
  while (node) {
    if (node instanceof Text) nodes.push(node);
    node = walker.nextNode();
  }
  return nodes;
}

function rangesFor(root: HTMLElement, query: string): Range[] {
  const nodes = searchableTextNodes(root);
  const text = nodes.map((node) => node.data).join("");
  const haystack = foldConversationFindText(text);
  const needle = foldConversationFindText(query);
  if (!needle) return [];

  const ranges: Range[] = [];
  let index = 0;
  let offset = 0;
  for (let start = haystack.indexOf(needle); start !== -1; start = haystack.indexOf(needle, start + needle.length)) {
    const end = start + needle.length;
    while (index < nodes.length && offset + nodes[index].length <= start) {
      offset += nodes[index++].length;
    }
    if (index === nodes.length) break;
    const range = new Range();
    range.setStart(nodes[index], start - offset);
    while (index < nodes.length && offset + nodes[index].length < end) {
      offset += nodes[index++].length;
    }
    if (index === nodes.length) break;
    range.setEnd(nodes[index], end - offset);
    ranges.push(range);
  }
  return ranges;
}

export class ConversationFindHighlighter {
  private readonly ranges: Range[] = [];
  private readonly activeRanges: Range[] = [];
  readonly visibleCounts = new Map<string, number>();

  constructor() {
    ensureRegistered();
    highlighters.add(this);
  }

  update(
    root: HTMLElement | null,
    query: string,
    active: ConversationFindMatch | null,
  ): Range | null {
    this.clear();
    const text = query.trim();
    if (!root || !text || !allHighlight || !activeHighlight) return null;
    const elements = root.querySelectorAll<HTMLElement>(MESSAGE_CONTENT);
    for (const element of elements) {
      const messageId = element.dataset.conversationMessageId;
      const ranges = rangesFor(element, text);
      if (messageId) this.visibleCounts.set(messageId, ranges.length);
      for (const [occurrence, range] of ranges.entries()) {
        if (active && active.messageId === messageId && active.occurrence === occurrence) {
          activeHighlight.add(range);
          this.activeRanges.push(range);
        } else {
          allHighlight.add(range);
          this.ranges.push(range);
        }
      }
    }
    return this.activeRanges.at(-1) ?? null;
  }

  clear() {
    for (const range of this.ranges) allHighlight?.delete(range);
    this.ranges.length = 0;
    for (const range of this.activeRanges) activeHighlight?.delete(range);
    this.activeRanges.length = 0;
    this.visibleCounts.clear();
  }

  destroy() {
    this.clear();
    highlighters.delete(this);
    releaseIfUnused();
  }
}
