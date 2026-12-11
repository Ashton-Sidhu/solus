import { msg } from "gt-react-native";
import type { DotMarkName } from "@solus/client-core/dot-marks";
import type { SessionPullRequestLink } from "@solus/contracts/session-pull-requests";
import {
  hasUnseenCompletion,
  listedTimeOf,
  shownStatusOf,
} from "@solus-mobile/features/sessions/session-list-rules";
import type { SessionPlacement, SessionRow } from "@solus-mobile/features/sessions/session-row";
import {
  pickSnoozePreset,
  resolveSnoozePresets,
  snoozeWakeLabel,
  type SnoozePreset,
} from "@solus-mobile/lib/client/state/threadSettled";
import {
  foldSearchQuery,
  rankSearchItems,
  scoreThreadSearch,
  type ThreadSearchSubject,
} from "@solus-mobile/lib/shared/paletteSearch";
import type { MenuAction } from "@react-native-menu/menu";

import { relativeTime } from "../../lib/time";
import { m, type MessageResolver } from "../../i18n/messages";

export type ThreadListV2Status =
  | "approval"
  | "input"
  | "request"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";
export type ThreadListV2SwipeAction = "archive" | "settle" | "unsettle" | "snooze" | "unsnooze";

export function resolveThreadListV2SnoozePresets(
  input: {
    readonly secondary: "snooze" | null;
    readonly now: string;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<SnoozePreset> {
  return input.secondary === "snooze" ? resolveSnoozePresets(new Date(input.now), resolve) : [];
}

export function resolveThreadListV2SnoozeMenuSelection(input: {
  readonly event: string;
  readonly displayedPresets: ReadonlyArray<SnoozePreset>;
  readonly now: Date;
}):
  | { readonly _tag: "selected"; readonly preset: SnoozePreset }
  | { readonly _tag: "expired" }
  | { readonly _tag: "not-snooze" } {
  if (!input.event.startsWith("snooze:")) return { _tag: "not-snooze" };
  const preset = pickSnoozePreset({
    shown: input.displayedPresets,
    id: input.event.slice("snooze:".length),
    now: input.now,
    resolve: m,
  });
  return preset ? { _tag: "selected", preset } : { _tag: "expired" };
}

export function resolveThreadListV2SwipeActions(input: {
  readonly variant: "card" | "slim";
  readonly settlementSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly snoozable: boolean;
  readonly snoozed?: boolean;
}): {
  readonly primary: Exclude<ThreadListV2SwipeAction, "snooze">;
  readonly secondary: "snooze" | null;
} {
  if (input.snoozed === true) {
    return { primary: "unsnooze", secondary: null };
  }
  const primary = input.settlementSupported
    ? input.variant === "slim"
      ? "unsettle"
      : "settle"
    : "archive";
  return {
    primary,
    secondary: input.snoozeSupported && input.snoozable ? "snooze" : null,
  };
}

export function layoutThreadListV2RowMenuActions(
  input: {
    readonly nested: boolean;
    readonly direct: readonly MenuAction[];
    readonly reorder: readonly MenuAction[];
    readonly pin: readonly MenuAction[];
    readonly secondary: readonly MenuAction[];
  },
  resolve: MessageResolver = m,
): MenuAction[] {
  if (!input.nested) {
    return [...input.direct, ...input.reorder, ...input.pin, ...input.secondary];
  }
  return [
    ...input.direct,
    ...input.pin,
    {
      id: "more",
      title: resolve(msg("More", { $context: "menu that holds more thread actions" })),
      image: "ellipsis.circle",
      subactions: [
        ...(input.reorder.length > 1
          ? [
              {
                id: "arrange-menu",
                title: resolve(msg("Arrange", { $context: "submenu for reordering threads" })),
                image: "arrow.up.arrow.down",
                subactions: [...input.reorder],
              },
            ]
          : input.reorder),
        ...input.secondary,
      ],
    },
  ];
}

export const THREAD_LIST_V2_SETTLED_INITIAL_COUNT = 10;
export const THREAD_LIST_V2_SETTLED_PAGE_COUNT = 25;

export function threadListV2ShowMoreAccessibilityLabel(
  hiddenCount: number,
  resolve: MessageResolver = m,
): string {
  return resolve(
    msg(
      "{count, plural, one {Show {count} more settled thread} other {Show {count} more settled threads}}",
    ),
    { count: Math.min(hiddenCount, THREAD_LIST_V2_SETTLED_PAGE_COUNT) },
  );
}

export function threadListV2RowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly variant: "card" | "slim";
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasQueuedMessages: boolean;
  },
  resolve: MessageResolver = m,
): string {
  const meta =
    input.variant === "slim"
      ? (input.snoozeWakeLabel ?? input.timeLabel)
      : input.woke
        ? resolve(msg("Woke", { $context: "thread came back from snooze" }))
        : (input.statusLabel ?? input.timeLabel);
  return [
    input.title,
    meta,
    input.providerNameLabel,
    input.hasQueuedMessages ? resolve(msg("messages queued to send")) : null,
  ]
    .filter(Boolean)
    .join(", ");
}

export function dotMarkShowsElapsedTime(mark: DotMarkName): boolean {
  return mark !== "starting" && mark !== "background" && mark !== "offline";
}

export interface SessionRowPlace {
  readonly variant: "card" | "slim";
  readonly isSnoozed: boolean;
  readonly isPinned: boolean;
}

export function sessionSnoozeWakeLabel(
  row: SessionRow,
  place: SessionRowPlace,
  nowMs: number,
  resolve: MessageResolver = m,
): string | undefined {
  const until = row.placement.snoozedUntil;
  return place.isSnoozed && until !== null
    ? snoozeWakeLabel(
        new Date(until).toISOString(),
        { now: new Date(nowMs).toISOString() },
        resolve,
      )
    : undefined;
}

export function sessionTimeLabel(
  row: SessionRow,
  place: SessionRowPlace,
  isWoke: boolean,
  nowMs: number,
  resolve: MessageResolver = m,
): string {
  if (place.isSnoozed && row.placement.snoozedUntil !== null) return "";
  if (place.isPinned && place.variant === "slim" && !place.isSnoozed) return "";
  if (
    place.variant === "card" &&
    (shownStatusOf(row) !== "ready" || isWoke || hasUnseenCompletion(row))
  )
    return "";
  return relativeTime(
    new Date(listedTimeOf(row, place.variant, place.isSnoozed)).toISOString(),
    nowMs,
    resolve,
  );
}

export function canMarkSessionUnread(row: SessionRow): boolean {
  return row.placement.completedAt !== null && row.turn !== "active";
}

export function sessionIssueKeys(row: SessionRow): ReadonlyArray<{ readonly displayKey: string }> {
  return (row.record.issues ?? []).flatMap((link) => {
    const url = link.url && URL.canParse(link.url) ? new URL(link.url) : null;
    if (!url) return [];
    const github =
      link.providerId === "github"
        ? url.pathname.match(/^\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)\/?$/)
        : null;
    const key = github?.[2] ?? link.reference;
    return key ? [{ displayKey: github ? `#${key}` : key }] : [];
  });
}

const SEARCHED_PULL_REQUEST_TITLES = 3;

function searchedPullRequests(
  links: readonly SessionPullRequestLink[],
): NonNullable<ThreadSearchSubject["pullRequests"]> {
  const updatedAt = (link: SessionPullRequestLink) => {
    const at = link.snapshot ? Date.parse(link.snapshot.updatedAt) : link.linkedAt;
    return Number.isNaN(at) ? 0 : at;
  };
  return links
    .flatMap((link) => {
      if (link.missing) return [];
      const [host, owner, repo] = link.repository.split("/");
      return host && owner && repo ? [{ link, repository: `${owner}/${repo}` }] : [];
    })
    .sort((left, right) => updatedAt(right.link) - updatedAt(left.link))
    .map(({ link, repository }, index) => ({
      number: link.number,
      title: index < SEARCHED_PULL_REQUEST_TITLES ? (link.snapshot?.title ?? null) : null,
      references: [`${repository}#${link.number}`, link.url],
    }));
}

const searchSubjects = new WeakMap<SessionRow, ThreadSearchSubject>();

export function sessionSearchSubject(row: SessionRow): ThreadSearchSubject {
  const held = searchSubjects.get(row);
  if (held) return held;
  const subject: ThreadSearchSubject = {
    id: row.sessionId,
    title: row.automationName ? `${row.automationName} ${row.title}` : row.title,
    branch: row.record.branch,
    projectTitle: null,
    environmentLabel: null,
    pullRequests: searchedPullRequests(row.pullRequests),
    activityAt: row.placement.lastActivityAt,
    opens: null,
  };
  searchSubjects.set(row, subject);
  return subject;
}

export function rankSessionSearch(
  rows: readonly SessionRow[],
  searchQuery: string,
  nowMs: number,
): readonly SessionRow[] | null {
  const query = foldSearchQuery(searchQuery);
  if (query.length === 0) return null;
  return rankSearchItems(rows, (row, options) =>
    scoreThreadSearch(query, sessionSearchSubject(row), nowMs, { ...options, picks: false }),
  ).map(({ item }) => item);
}

export function createSessionSearchRank(rowOf: (key: string) => SessionRow | undefined) {
  return (
    candidates: readonly SessionPlacement[],
    searchQuery: string,
  ): readonly SessionPlacement[] | null => {
    const placementByRow = new Map<SessionRow, SessionPlacement>();
    for (const placement of candidates) {
      const row = rowOf(placement.key);
      if (row) placementByRow.set(row, placement);
    }
    return (
      rankSessionSearch([...placementByRow.keys()], searchQuery, Date.now())?.flatMap((row) => {
        const placement = placementByRow.get(row);
        return placement ? [placement] : [];
      }) ?? null
    );
  };
}
