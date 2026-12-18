import type { NotificationSubjectKind, SolusNotification } from "@solus/contracts/notifications";
import { hubRowKey, type HubRow } from "@solus/client-core/notifications/merge";
import { notificationActor, notificationAge, shownEvent } from "@solus/client-core/notifications/presentation";
import { notificationHeadline } from "@solus/client-core/notifications/subjects/index";

export const NOTIFICATION_ROW_HEIGHT = 62;

export interface NotificationGroupSpec {
  key: string;
  label: string;
  rows: HubRow[];
}

export interface NotificationRowText {
  title: string;
  headline: string;
  actor: string | null;
  text: string | null;
  source: string;
  age: string;
  eventCount: number;
  isUnread: boolean;
  isDone: boolean;
}

const SUBJECT_LABELS = {
  session: "Session",
  work: "Work",
  issue: "Issue",
  "pull-request": "Pull request",
  automation: "Automation",
  machine: "Machine",
  service: "Service",
} satisfies Record<Exclude<NotificationSubjectKind, "app">, string>;

export function subjectLabel({ head: { subject } }: SolusNotification): string {
  return subject.kind === "app" ? subject.name : SUBJECT_LABELS[subject.kind];
}

export function notificationRowText({ notification }: HubRow, source: string, now: number): NotificationRowText {
  const { title, head, eventCount, readAt, doneAt } = notification;
  const shown = shownEvent(notification);
  return {
    title,
    headline: notificationHeadline(shown),
    actor: notificationActor(shown),
    text: shown.text,
    source,
    age: notificationAge(head.createdAt, now),
    eventCount,
    isUnread: readAt === null,
    isDone: doneAt !== null,
  };
}

export function filledGroups(groups: readonly NotificationGroupSpec[]): NotificationGroupSpec[] {
  return groups.filter((group) => group.rows.length > 0);
}

export function rowKeysInOrder(groups: readonly NotificationGroupSpec[]): string[] {
  return groups.flatMap((group) => group.rows.map(hubRowKey));
}

export function keyBeside(keys: readonly string[], key: string | null, offset: 1 | -1): string | null {
  const index = key === null ? -1 : keys.indexOf(key);
  if (index === -1) return keys.at(offset === 1 ? 0 : -1) ?? null;
  return keys[index + offset] ?? null;
}
