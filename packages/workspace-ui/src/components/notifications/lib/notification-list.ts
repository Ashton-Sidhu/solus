import { compareHubRows, hubRowKey, type HubRow } from "@solus/client-core/notifications/merge";
import { notificationActor, shownEvent } from "@solus/client-core/notifications/presentation";
import { notificationHeadline } from "@solus/client-core/notifications/subjects/index";
import type { HubSourceState } from "@solus/client-core/notifications/hub-client";
import { hasMergeConflicts } from "@solus/client-core/pr-list-status";
import type { SubjectEvent } from "@solus/contracts/notifications";
import type { PullRequest } from "@solus/contracts/providers";
import { timelineTime } from "../../ui/timeline/timeline-date";

export type InboxView = "inbox" | "unread" | "needs_you" | "done";

export interface NotificationGroupSpec {
  key: string;
  start: number;
  label: string;
  rows: HubRow[];
  total: number;
  unread: number;
  needsYou: number;
  expanded: boolean;
  limit: number;
}

export function inboxPeriods(now: number) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  const today = date.getTime();
  const monday = date.getDate() - (date.getDay() + 6) % 7;
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const week = date.setDate(monday);
  const periods = [
    { start: today, label: "Today" },
    { start: yesterday.getTime(), label: "Yesterday" },
  ];
  if (week < yesterday.getTime()) periods.push({ start: week, label: "Earlier this week" });
  periods.push({ start: 0, label: "Older" });
  return periods;
}

function periodCounts(sources: HubSourceState[], start: number, view: InboxView, totals: { inbox: number; unread: number; needs_you: number }) {
  let total = 0;
  let unread = 0;
  let needsYou = 0;
  for (const { pages } of sources) {
    for (const [name, page] of Object.entries(pages)) {
      const period = page.periods?.find(item => item.start === start);
      if (!period) continue;
      if (name !== "done") {
        totals.inbox += period.total;
        totals.unread += period.unread;
        if (name === "needs_you") totals.needs_you += period.total;
      }
      if (view === "needs_you" && name !== "needs_you") continue;
      total += view === "unread" ? period.unread : period.total;
      if (name !== "done") unread += period.unread;
      if (name === "needs_you") needsYou += view === "unread" ? period.unread : period.total;
    }
  }
  return { total, unread, needsYou };
}

export function inboxTimeline(
  rows: HubRow[], sources: HubSourceState[], view: InboxView,
  periods: ReturnType<typeof inboxPeriods>, searching: boolean,
  disclosure: ReadonlyMap<string, boolean>, limits: ReadonlyMap<string, number>,
) {
  const totals = { inbox: 0, needs_you: 0, unread: 0 };
  const groups: NotificationGroupSpec[] = [];
  const buckets = periods.map((): HubRow[] => []);
  for (const row of rows.sort(compareHubRows)) {
    const index = periods.findIndex(period => row.notification.head.createdAt >= period.start);
    buckets[index]?.push(row);
  }
  for (const [index, { start, label }] of periods.entries()) {
    const key = view + "/" + start;
    const bucket = buckets[index];
    const counts = periodCounts(sources, start, view, totals);
    const { unread, needsYou } = counts;
    const total = Math.max(counts.total, bucket.length);
    if (!total) continue;
    const expanded = disclosure.get(key) ?? (searching || view === "needs_you" || view === "unread" || groups.length === 0);
    const limit = limits.get(key) ?? (total > 12 && view === "inbox" && !searching ? 6 : 25);
    groups.push({ key, start, label, total, unread, needsYou, expanded, limit, rows: expanded ? bucket.slice(0, limit) : [] });
  }
  return { groups, totals };
}

export function notificationRowText({ notification }: HubRow, now?: number) {
  const { head, readAt } = notification;
  const event = shownEvent(notification);
  const headline = notificationHeadline(event);
  const actor = event.facts.kind === "mention" ? notificationActor(event) : null;
  const preview = event.subject.kind === "automation" || event.subject.kind === "app"
    ? event.text || headline
    : actor ? `${actor} mentioned you` : headline;
  return {
    title: notification.title,
    preview,
    time: timelineTime(head.createdAt, now),
    timestamp: new Date(head.createdAt).toLocaleString(),
    unread: readAt === null,
  };
}

export function notificationContext({ notification }: HubRow, source: string, muted: boolean, pr: Pick<PullRequest, "headRef" | "baseRef"> | null) {
  const event = shownEvent(notification);
  const { subject } = event;
  if (subject.kind === "pull-request") {
    const { owner, repo, number } = subject.pr;
    const branches = pr?.headRef && pr.baseRef ? `${pr.headRef} → ${pr.baseRef}` : null;
    return [`${owner}/${repo} #${number}`, branches, muted && "Muted"].filter(Boolean).join(" · ");
  }
  const origin = subject.kind === "automation" ? null : notificationActor(event);
  return [notificationHeadline(event), origin, source, notification.ask && "Needs you", muted && "Muted"].filter(Boolean).join(" · ");
}

export function pullRequestNotice(event: SubjectEvent, pr: Pick<PullRequest, "state" | "mergeStateStatus" | "mergeable"> | null) {
  if (event.facts.kind !== "pr.conflicted") return { label: notificationHeadline(event), conflict: false };
  if (pr?.state === "merged") return { label: "Merged", conflict: false };
  if (pr?.state === "closed") return { label: "Closed without a merge", conflict: false };
  if (pr?.mergeable === true && !hasMergeConflicts(pr)) return { label: "Merge conflict resolved", conflict: false };
  if (event.resolvedAt !== null && !(pr && hasMergeConflicts(pr))) return { label: "Merge conflict reported", conflict: false };
  return {
    label: event.facts.agentWatches ? "Resolve conflicts before merging · an agent watches" : "Resolve conflicts before merging",
    conflict: true,
  };
}

export function rowKeysInOrder(groups: readonly NotificationGroupSpec[]): string[] {
  return groups.flatMap((group) => group.rows.map(hubRowKey));
}

export function keyBeside(keys: readonly string[], key: string | null, offset: 1 | -1): string | null {
  const index = key === null ? -1 : keys.indexOf(key);
  if (index === -1) return keys.at(offset === 1 ? 0 : -1) ?? null;
  return keys[index + offset] ?? null;
}

// Measure a few adjacent rows together so an open reply can grow without estimating its height.
export function timelineBlocks(groups: NotificationGroupSpec[]) {
  const blocks: { key: string; group: NotificationGroupSpec; rows: HubRow[]; offset: number }[] = [];
  for (const group of groups) {
    for (let offset = 0; offset < Math.max(1, group.rows.length); offset += 6) {
      blocks.push({ key: group.key + "/" + offset, group, offset, rows: group.rows.slice(offset, offset + 6) });
    }
  }
  return blocks;
}
