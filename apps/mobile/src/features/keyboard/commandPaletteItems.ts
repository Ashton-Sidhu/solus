import { sameItems } from "@solus/client-core/keep-equal";
import type { SessionPullRequestLink } from "@solus/contracts/session-pull-requests";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import {
  foldSearchQuery,
  scoreThreadSearch,
  type ThreadSearchSubject,
  PALETTE_SECONDARY_LIMIT,
  PALETTE_THREAD_LIMIT,
  rankSearchGroups,
  scoreSearchTerms,
  type SearchMatchHint,
  type SearchRange,
  type SearchTermsMatch,
} from "@solus-mobile/lib/shared/paletteSearch";

export interface PaletteFolder {
  readonly hostId: string;
  readonly path: string;
  readonly title: string;
}

export interface PaletteSession {
  readonly key: string;
  readonly hostId: string;
  readonly sessionId: string;
  readonly title: string;
  readonly branch: string | null | undefined;
  readonly folderPath: string;
  readonly hostLabel: string;
  readonly activityAt: number;
  readonly pullRequests: ReadonlyArray<SessionPullRequestLink>;
}

let heldRows: ReadonlyArray<SessionRow> | null = null;
let heldSessions: ReadonlyArray<PaletteSession> = [];

export function paletteSessions(rows: ReadonlyArray<SessionRow>): ReadonlyArray<PaletteSession> {
  if (rows === heldRows) return heldSessions;
  heldRows = rows;
  const heldByKey = new Map(heldSessions.map((session) => [session.key, session]));
  const next = rows.flatMap((row): PaletteSession[] => {
    if (!row.placement.isListed || row.placement.archivedAt !== null) return [];
    const held = heldByKey.get(row.key);
    return [
      held &&
      held.title === row.title &&
      held.branch === row.record.branch &&
      held.folderPath === row.placement.folderPath &&
      held.hostLabel === row.hostLabel &&
      held.activityAt === row.record.lastActivityAt &&
      held.pullRequests === row.pullRequests
        ? held
        : {
            key: row.key,
            hostId: row.hostId,
            sessionId: row.sessionId,
            title: row.title,
            branch: row.record.branch,
            folderPath: row.placement.folderPath,
            hostLabel: row.hostLabel,
            activityAt: row.record.lastActivityAt,
            pullRequests: row.pullRequests,
          },
    ];
  });
  if (!sameItems(next, heldSessions)) heldSessions = next;
  return heldSessions;
}

const SEARCHED_PULL_REQUEST_TITLES = 3;
const sessionOpens = new Map<string, number>();
const pullRequestTerms = new WeakMap<
  ReadonlyArray<SessionPullRequestLink>,
  NonNullable<ThreadSearchSubject["pullRequests"]>
>();

export function noteSessionOpen(key: string, now: number): void {
  sessionOpens.set(key, now);
}

function pullRequestTermsOf(links: ReadonlyArray<SessionPullRequestLink>) {
  const kept = pullRequestTerms.get(links);
  if (kept) return kept;
  const terms = links
    .flatMap((link) => {
      const [host, owner, repo] = link.repository.split("/");
      if (link.missing || !host || !owner || !repo) return [];
      return [
        {
          link,
          repository: `${owner}/${repo}`,
          updatedAt: link.snapshot ? Date.parse(link.snapshot.updatedAt) || 0 : link.linkedAt,
        },
      ];
    })
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .map(({ link, repository }, index) => ({
      number: link.number,
      title: index < SEARCHED_PULL_REQUEST_TITLES ? (link.snapshot?.title ?? null) : null,
      references: [`${repository}#${link.number}`, link.url],
    }));
  pullRequestTerms.set(links, terms);
  return terms;
}

export function sessionSearchSubject(
  session: PaletteSession,
  folderTitle: string | null,
  hostLabel: string | null,
): ThreadSearchSubject {
  const openedAt = sessionOpens.get(session.key);
  return {
    id: session.sessionId,
    title: session.title,
    branch: session.branch,
    projectTitle: folderTitle,
    environmentLabel: hostLabel,
    pullRequests: pullRequestTermsOf(session.pullRequests),
    activityAt: session.activityAt,
    opens: openedAt === undefined ? null : { score: 1, picks: [], openedAt },
  };
}

export interface CommandPaletteItem {
  readonly key: string;
  readonly kind: "action" | "folder" | "session";
  readonly folder?: PaletteFolder;
  readonly title: string;
  readonly detail?: string;
  readonly searchTerms: ReadonlyArray<string>;
  readonly sessionSearch?: ThreadSearchSubject;
  readonly secondary?: boolean;
  readonly run: () => void;
}

export interface CommandPaletteResult extends CommandPaletteItem {
  readonly fromMessages?: boolean;
  readonly titleRanges?: ReadonlyArray<SearchRange>;
  readonly matchHint?: SearchMatchHint;
}

export function filterCommandPaletteItems(
  items: ReadonlyArray<CommandPaletteItem>,
  query: string,
  messageMatchKeys: ReadonlyArray<string>,
  now = Date.now(),
  linkedKeys?: ReadonlySet<string>,
): CommandPaletteResult[] {
  const actionsOnly = query.startsWith(">");
  const normalizedQuery = foldSearchQuery(actionsOnly ? query.slice(1) : query);
  const candidates = actionsOnly ? items.filter((item) => item.kind === "action") : items;
  if (!normalizedQuery) return candidates.filter((item) => item.kind !== "folder");

  const kinds = ["action", "session", "folder"] as const;
  const groups = rankSearchGroups(
    kinds.map((kind) => ({ group: kind, items: candidates.filter((item) => item.kind === kind) })),
    (
      item,
      options,
    ): (SearchTermsMatch & { explain?: () => SearchMatchHint | undefined }) | null => {
      if (item.kind === "session" && linkedKeys?.has(item.key)) {
        return { score: 1, quality: 1, strong: true, ranges: [] };
      }
      const match = item.sessionSearch
        ? scoreThreadSearch(normalizedQuery, item.sessionSearch, now, options)
        : scoreSearchTerms(normalizedQuery, [item.title, ...item.searchTerms], options);
      return match && item.secondary ? { ...match, groupQuality: 0 } : match;
    },
  );
  const sessionsMatch = groups.some(({ group }) => group === "session");
  const ranked = groups.flatMap(({ group, ranked: entries }) =>
    [...entries]
      .sort(
        (left, right) =>
          Number(linkedKeys?.has(right.item.key) ?? false) - Number(linkedKeys?.has(left.item.key) ?? false) ||
          Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false),
      )
      .slice(
        0,
        group === "session"
          ? PALETTE_THREAD_LIMIT
          : sessionsMatch && !actionsOnly
            ? PALETTE_SECONDARY_LIMIT
            : entries.length,
      )
      .map(({ item, match }): CommandPaletteResult => {
        const matchHint = match.explain?.();
        return { ...item, titleRanges: match.ranges, ...(matchHint ? { matchHint } : {}) };
      }),
  );
  if (actionsOnly) return ranked;

  const listed = new Set(ranked.map((item) => item.key));
  const sessionByKey = new Map(
    items.filter((item) => item.kind === "session").map((item) => [item.key, item]),
  );
  const fromMessages = messageMatchKeys.flatMap((key) => {
    const item = sessionByKey.get(key);
    return item && !listed.has(key) ? [{ ...item, fromMessages: true }] : [];
  });
  return [...ranked, ...fromMessages];
}

export function nextPaletteIndex(index: number, direction: -1 | 1, count: number) {
  return count === 0 ? 0 : (index + direction + count) % count;
}
