import type { Attachment } from "svelte/attachments";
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

const visualTexts = new WeakMap<Element, string>();
const visualListeners = new Set<() => void>();
const VISUAL_STATE = "conversationFind";

export function findableVisual(text: string | undefined): Attachment<HTMLElement> {
  return (element) => {
    if (!text) return;
    visualTexts.set(element, foldConversationFindText(text));
    for (const listener of visualListeners) listener();
    return () => {
      visualTexts.delete(element);
      for (const listener of visualListeners) listener();
    };
  };
}

export function onFindableVisualChange(listener: () => void): () => void {
  visualListeners.add(listener);
  return () => visualListeners.delete(listener);
}

interface SearchableNodes {
  texts: Text[];
  visuals: { element: HTMLElement; at: number }[];
}

function searchableNodes(root: HTMLElement): SearchableNodes {
  const texts: Text[] = [];
  const visuals: SearchableNodes["visuals"] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node instanceof Element) return visualTexts.has(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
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
  let length = 0;
  let node = walker.nextNode();
  while (node) {
    if (node instanceof Text) {
      texts.push(node);
      length += node.length;
    } else if (node instanceof HTMLElement) {
      visuals.push({ element: node, at: length });
    }
    node = walker.nextNode();
  }
  return { texts, visuals };
}

function matchesFor(root: HTMLElement, query: string): (Range | HTMLElement)[] {
  const needle = foldConversationFindText(query);
  if (!needle) return [];
  const { texts: nodes, visuals } = searchableNodes(root);
  const haystack = foldConversationFindText(nodes.map((node) => node.data).join(""));

  const matches: (Range | HTMLElement)[] = [];
  let visual = 0;
  const addVisualsUpTo = (offset: number) => {
    for (; visual < visuals.length && visuals[visual].at <= offset; visual++) {
      const { element } = visuals[visual];
      if (visualTexts.get(element)?.includes(needle)) matches.push(element);
    }
  };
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
    addVisualsUpTo(start);
    matches.push(range);
  }
  addVisualsUpTo(Infinity);
  return matches;
}

export class ConversationFindHighlighter {
  private readonly ranges: Range[] = [];
  private readonly activeRanges: Range[] = [];
  private readonly visuals: HTMLElement[] = [];
  private activeVisual: HTMLElement | null = null;
  readonly visibleCounts = new Map<string, number>();

  constructor() {
    ensureRegistered();
    highlighters.add(this);
  }

  update(
    root: HTMLElement | null,
    query: string,
    active: ConversationFindMatch | null,
  ): Range | HTMLElement | null {
    this.clear();
    const text = query.trim();
    if (!root || !text || !allHighlight || !activeHighlight) return null;
    const elements = root.querySelectorAll<HTMLElement>(MESSAGE_CONTENT);
    for (const element of elements) {
      const messageId = element.dataset.conversationMessageId;
      const matches = matchesFor(element, text);
      if (messageId) this.visibleCounts.set(messageId, matches.length);
      for (const [occurrence, match] of matches.entries()) {
        const isActive = active !== null && active.messageId === messageId && active.occurrence === occurrence;
        if (match instanceof HTMLElement) {
          match.dataset[VISUAL_STATE] = isActive ? "active" : "match";
          this.visuals.push(match);
          if (isActive) this.activeVisual = match;
        } else if (isActive) {
          activeHighlight.add(match);
          this.activeRanges.push(match);
        } else {
          allHighlight.add(match);
          this.ranges.push(match);
        }
      }
    }
    return this.activeRanges.at(-1) ?? this.activeVisual;
  }

  clear() {
    for (const range of this.ranges) allHighlight?.delete(range);
    this.ranges.length = 0;
    for (const range of this.activeRanges) activeHighlight?.delete(range);
    this.activeRanges.length = 0;
    for (const visual of this.visuals) delete visual.dataset[VISUAL_STATE];
    this.visuals.length = 0;
    this.activeVisual = null;
    this.visibleCounts.clear();
  }

  destroy() {
    this.clear();
    highlighters.delete(this);
    releaseIfUnused();
  }
}
