import { useCallback, useMemo, useRef } from "react";
import { useListened } from "@solus-mobile/app/app-context";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import type {
  ConversationMeta,
  ConversationStore,
} from "@solus-mobile/features/conversation/conversation-store";
import {
  hasOwnCard,
  type PendingPermission,
  type PendingQuestion,
} from "@solus-mobile/features/conversation/lib/pending-requests";
import { selectWorkingDirectory } from "@solus-mobile/features/conversation/meta-answers";
import { useSessionStore as useStoreOf } from "@solus-mobile/features/conversation/use-session-store";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { formatAnswer } from "@solus/contracts/question-answer";
import type { QuestionItem, QuestionOption } from "@solus/contracts/types";
import { solus } from "../../runtime";
import { useOptionalConversationMeta } from "./rows/work-meta";

export interface ChildSessionRequest {
  readonly hostId: string;
  readonly sessionId: string;
  readonly title: string;
  readonly hasPermission: boolean;
}

export interface QuestionDraft {
  readonly chosen: readonly string[];
  readonly remark: string;
}

export interface QuestionAttachmentState {
  readonly count: number;
  readonly isBlocked: boolean;
}

const EMPTY_DRAFT: QuestionDraft = { chosen: [], remark: "" };
const NO_ATTACHMENTS: QuestionAttachmentState = { count: 0, isBlocked: false };
const NO_CHILD_REQUESTS: readonly ChildSessionRequest[] = [];

export function displayedPermission(
  permissions: readonly PendingPermission[],
): PendingPermission | null {
  return permissions.find((permission) => !permission.expired) ?? permissions[0] ?? null;
}

export function openQuestion(questions: readonly PendingQuestion[]): PendingQuestion | null {
  return questions.find((question) => !question.expired && !hasOwnCard(question)) ?? null;
}

export function useShownPermission(store: ConversationStore): PendingPermission | null {
  const select = useCallback(
    (meta: ConversationMeta) => {
      const permission = displayedPermission(meta.permissions);
      return permission && !store.controller.requestWaitsOn(permission) ? permission : null;
    },
    [store],
  );
  return useConversationMeta(store, select);
}

export function useWaitingPermission(store: ConversationStore): PendingPermission | null {
  const select = useCallback(
    (meta: ConversationMeta) => {
      const permission = displayedPermission(meta.permissions);
      return permission && store.controller.requestWaitsOn(permission) ? permission : null;
    },
    [store],
  );
  return useConversationMeta(store, select);
}

export function useShownQuestion(store: ConversationStore): PendingQuestion | null {
  const select = useCallback(
    (meta: ConversationMeta) => {
      const question = openQuestion(meta.questions);
      return question && !store.controller.requestWaitsOn(question) ? question : null;
    },
    [store],
  );
  return useConversationMeta(store, select);
}

export function useWaitingQuestion(store: ConversationStore): PendingQuestion | null {
  const select = useCallback(
    (meta: ConversationMeta) => {
      const question = openQuestion(meta.questions);
      return question && store.controller.requestWaitsOn(question) ? question : null;
    },
    [store],
  );
  return useConversationMeta(store, select);
}

export function useHasRequestPanels(store: ConversationStore): boolean {
  const select = useCallback(
    (meta: ConversationMeta) => {
      const permission = displayedPermission(meta.permissions);
      const question = openQuestion(meta.questions);
      return (
        Boolean(permission && store.controller.requestWaitsOn(permission)) ||
        Boolean(question && store.controller.requestWaitsOn(question)) ||
        meta.pendingPlan !== null ||
        meta.agentPlans.length > 0
      );
    },
    [store],
  );
  return useConversationMeta(store, select);
}

export function usePrivateInputActive(store: ConversationStore): boolean {
  const select = useCallback(
    (meta: ConversationMeta) =>
      meta.questions.some(
        (question) =>
          !question.expired &&
          question.kind === "secret" &&
          !store.controller.requestWaitsOn(question),
      ),
    [store],
  );
  return useConversationMeta(store, select);
}

export function permissionTakesFeedback(permission: PendingPermission): boolean {
  return (
    permission.supportsFeedback === true &&
    !permission.expired &&
    permission.options.some((option) => option.kind === "deny")
  );
}

export async function sendPermissionFeedback(
  store: ConversationStore,
  permission: PendingPermission,
  text: string,
): Promise<boolean> {
  const deny = permission.options.find((option) => option.kind === "deny");
  const feedback = text.trim();
  if (!deny || !feedback || !permissionTakesFeedback(permission)) return false;
  return store.controller.respondToPermission(permission.questionId, deny.id, feedback);
}

export function permissionOptionTone(
  permission: PendingPermission,
  optionId: string,
): "primary" | "secondary" | "danger" {
  const option = permission.options.find((candidate) => candidate.id === optionId);
  if (option?.kind === "deny" || option?.kind?.startsWith("reject")) return "danger";
  const firstAllow =
    permission.options.find((candidate) => candidate.kind?.startsWith("allow"))?.id ??
    permission.options[0]?.id;
  return optionId === firstAllow ? "primary" : "secondary";
}

export function questionItemId(item: QuestionItem): string {
  return item.id ?? item.question;
}

export function questionOptionValue(option: QuestionOption): string {
  return option.label.trim();
}

export function questionDraft(
  drafts: Readonly<Record<string, QuestionDraft>>,
  itemId: string,
): QuestionDraft {
  return drafts[itemId] ?? EMPTY_DRAFT;
}

export function toggleQuestionChoice(
  item: QuestionItem,
  draft: QuestionDraft,
  value: string,
): QuestionDraft {
  const chosen = draft.chosen.includes(value)
    ? draft.chosen.filter((entry) => entry !== value)
    : item.multiSelect
      ? [...draft.chosen, value]
      : [value];
  return { chosen, remark: draft.remark };
}

export function typeQuestionRemark(draft: QuestionDraft, remark: string): QuestionDraft {
  return { chosen: draft.chosen, remark };
}

function isItemAnswered(
  item: QuestionItem,
  draft: QuestionDraft,
  attachments: QuestionAttachmentState,
): boolean {
  if (attachments.isBlocked) return false;
  if (draft.remark.trim().length > 0 || item.multiSelect) return true;
  const values = new Set(item.options.map(questionOptionValue).filter((value) => value.length > 0));
  return draft.chosen.some((value) => values.has(value.trim())) || attachments.count > 0;
}

export function isQuestionAnswerReady(
  question: Pick<PendingQuestion, "questions">,
  drafts: Readonly<Record<string, QuestionDraft>>,
  attachmentsOf: (itemId: string) => QuestionAttachmentState = () => NO_ATTACHMENTS,
): boolean {
  return question.questions.every((item) => {
    const itemId = questionItemId(item);
    return isItemAnswered(item, questionDraft(drafts, itemId), attachmentsOf(itemId));
  });
}

export function questionAnswers(
  question: Pick<PendingQuestion, "questions">,
  drafts: Readonly<Record<string, QuestionDraft>>,
  attachmentPaths: Readonly<Record<string, readonly string[]>> = {},
): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const item of question.questions) {
    const itemId = questionItemId(item);
    const draft = questionDraft(drafts, itemId);
    answers[itemId] = formatAnswer(draft.chosen.join(", "), draft.remark, attachmentPaths[itemId]);
  }
  return answers;
}

export function childSessionRequests(
  rows: readonly SessionRow[],
  hostId: string,
  sessionId: string,
  previous: readonly ChildSessionRequest[],
): readonly ChildSessionRequest[] {
  const children = new Map<string, SessionRow[]>();
  for (const row of rows) {
    const parent = row.record.parentSessionId;
    if (row.hostId !== hostId || !parent) continue;
    const siblings = children.get(parent);
    if (siblings) siblings.push(row);
    else children.set(parent, [row]);
  }
  if (children.size === 0) return previous.length === 0 ? previous : NO_CHILD_REQUESTS;
  const seen = new Set([sessionId]);
  const pending = [sessionId];
  const next: ChildSessionRequest[] = [];
  for (const parent of pending) {
    for (const row of children.get(parent) ?? []) {
      if (seen.has(row.sessionId)) continue;
      seen.add(row.sessionId);
      pending.push(row.sessionId);
      if (row.status !== "approval" && row.status !== "input") continue;
      next.push({
        hostId,
        sessionId: row.sessionId,
        title: row.title,
        hasPermission: row.status === "approval",
      });
    }
  }
  const isSame =
    next.length === previous.length &&
    next.every((request, index) => {
      const held = previous[index]!;
      return (
        held.sessionId === request.sessionId &&
        held.title === request.title &&
        held.hasPermission === request.hasPermission
      );
    });
  if (isSame) return previous;
  return next.length === 0 ? NO_CHILD_REQUESTS : next;
}

export interface ChildQuestion {
  readonly store: ConversationStore;
  readonly question: PendingQuestion;
  readonly title: string;
  readonly workspaceRoot: string | null;
}

// The first child session that asks a question, so the parent's screen can show it above the composer.
export function useChildQuestion(hostId: string, sessionId: string): ChildQuestion | null {
  const child = useChildSessionRequests(hostId, sessionId).find((request) => !request.hasPermission);
  const store = useStoreOf(solus, child?.hostId ?? null, child?.sessionId ?? null);
  const select = useCallback(
    (meta: ConversationMeta) => {
      const question = openQuestion(meta.questions);
      return question && store && !store.controller.requestWaitsOn(question) ? question : null;
    },
    [store],
  );
  const question = useOptionalConversationMeta(store, select, null);
  const workspaceRoot = useOptionalConversationMeta(store, selectWorkingDirectory, null);
  const title = child?.title;
  return useMemo(
    () => (store && question && title !== undefined ? { store, question, title, workspaceRoot } : null),
    [store, question, title, workspaceRoot],
  );
}

export function useChildSessionRequests(
  hostId: string,
  sessionId: string,
): readonly ChildSessionRequest[] {
  const held = useRef<{
    rows: readonly SessionRow[];
    hostId: string;
    sessionId: string;
    requests: readonly ChildSessionRequest[];
  } | null>(null);
  return useListened(solus.sessionList.changes, () => {
    const rows = solus.sessionList.rows();
    const current = held.current;
    if (current && current.rows === rows && current.hostId === hostId && current.sessionId === sessionId)
      return current.requests;
    const sameSession = current?.hostId === hostId && current.sessionId === sessionId;
    const requests = childSessionRequests(
      rows,
      hostId,
      sessionId,
      sameSession ? current.requests : NO_CHILD_REQUESTS,
    );
    held.current = { rows, hostId, sessionId, requests };
    return requests;
  });
}
