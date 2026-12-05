

import type { ConversationWidth } from "@solus/contracts/settings";
import type { PromptVia } from "@solus/contracts/types";
import { hostNoticeKind } from "@solus/client-core/host-notice";
import type { RelaySource, UpdateLine } from "@solus/contracts/session-exchange";
import { RELAY_STATE_VERBS } from "@solus/contracts/session-exchange";
import { relayTitle } from "../agent-conversation/lib/relay";

const REM = 16;



const READING_MAX = 68 * REM;
const READING_PCT = 0.65;
const NARROW_GUTTER = 4 * REM;
const READING_FLOOR = 46 * REM;
const NARROW_MEASURE = 40 * REM;


const SCROLL_PADDING = 32;



export const MIN_GUTTER = 60;


const ACTIVE_LINE = 96;

export interface NavItem {
  id: string;
  label: string;
}

export function indexMinimapNodes(container: HTMLElement, items: NavItem[]) {
  const nodes = new Map<string, HTMLElement>();
  for (const node of container.querySelectorAll<HTMLElement>("[data-nav-msg-id]")) {
    const id = node.dataset.navMsgId;
    if (id) nodes.set(id, node);
  }
  return { nodes, firstMountedIndex: items.findIndex((item) => nodes.has(item.id)) };
}

function readingWidth(inner: number, width: ConversationWidth): number {
  if (width === "full") return inner;
  const filled = Math.max(0, inner - NARROW_GUTTER);
  if (width === "narrow") return Math.min(filled, NARROW_MEASURE);
  return Math.min(READING_MAX, Math.max(inner * READING_PCT, Math.min(filled, READING_FLOOR)));
}

export function gutterWidth(paneWidth: number, width: ConversationWidth): number {
  if (paneWidth <= 0) return 0;
  const inner = Math.max(0, paneWidth - SCROLL_PADDING);
  return Math.max(0, (paneWidth - readingWidth(inner, width)) / 2);
}

export function hasRoomForRail(paneWidth: number, width: ConversationWidth): boolean {
  return gutterWidth(paneWidth, width) >= MIN_GUTTER;
}

export function pickActiveIndex(
  count: number,
  topAt: (i: number) => number | null,
  firstMountedIndex = 0,
): number {
  let active = Math.max(0, firstMountedIndex - 1);
  for (let i = Math.max(0, firstMountedIndex); i < count; i++) {
    const mountedTop = topAt(i);
    const top =
      mountedTop ??
      (i < firstMountedIndex
        ? Number.NEGATIVE_INFINITY
        : Number.POSITIVE_INFINITY);
    if (top - ACTIVE_LINE <= 0) active = i;
    else break;
  }
  return active;
}

export function previewText(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  return clean || "Attachment";
}

interface NavSourceMessage {
  id: string;
  role: string;
  content: string;
  via?: PromptVia;
  relay?: RelaySource[];
  updateLine?: UpdateLine;
}

function relayLabel(relay: readonly RelaySource[]): string {
  return relay.map((source) => `${relayTitle(source)} ${RELAY_STATE_VERBS[source.state]}`).join(", ");
}

export function createNavItemBuilder(): (messages: readonly NavSourceMessage[]) => NavItem[] {
  const cache = new WeakMap<object, { content: string; item: NavItem | null }>();
  let previous: NavItem[] = [];

  return function build(messages: readonly NavSourceMessage[]): NavItem[] {
    const next: NavItem[] = [];
    let matchesPrevious = true;
    for (const message of messages) {
      if (message.role !== "user" && !message.relay && !message.updateLine) continue;
      const cached = cache.get(message);
      let item: NavItem | null;
      if (cached && cached.content === message.content) {
        item = cached.item;
      } else {
        item = message.updateLine
          ? { id: message.id, label: `${message.updateLine.title} ${message.updateLine.text}` }
          : message.relay
          ? { id: message.id, label: relayLabel(message.relay) }
          : hostNoticeKind(message)
            ? null
            : { id: message.id, label: previewText(message.content) };
        cache.set(message, { content: message.content, item });
      }
      if (!item) continue;
      if (matchesPrevious && previous[next.length] !== item) matchesPrevious = false;
      next.push(item);
    }
    if (matchesPrevious && next.length === previous.length) return previous;
    previous = next;
    return next;
  };
}
