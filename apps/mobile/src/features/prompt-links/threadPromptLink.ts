import * as Dialog from "../../components/ui/Dialog";
import type { NavigationState, PartialState } from "@react-navigation/native";
import type { LinkedPrompt } from "@solus-mobile/lib/shared/promptLinks";
import { parseThreadLinkPrompt } from "@solus-mobile/lib/shared/promptLinksCopy";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { findStackRoute } from "../../lib/appLinking";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { solus } from "../../runtime";
import { applyLinkedPromptToThreadDraft } from "./prompt-link-actions";
import {
  promptLinkNotice,
  promptLinkSearchFromParams,
  stepPendingPromptLink,
} from "./prompt-link-model";

const THREAD_LINK_KEYS = ["prompt"];

type PendingThreadLink = {
  readonly ref: { readonly environmentId: string; readonly threadId: string };
  readonly prompt: LinkedPrompt;
};

function firstString(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" && first.length > 0 ? first : null;
}

let pendingLink: PendingThreadLink | null = null;
let stopWaitingForRow: (() => void) | null = null;
let stopWaitingForConversation: (() => void) | null = null;

export function takeThreadPromptLink(
  state: PartialState<NavigationState> | undefined,
): PartialState<NavigationState> | undefined {
  if (!state) return state;
  const index = state.routes.findIndex((route) => route.name === "Thread");
  const route = state.routes[index];
  const params = route?.params as Readonly<Record<string, unknown>> | undefined;
  const search = promptLinkSearchFromParams(params, THREAD_LINK_KEYS);
  if (!route || !params || search === null) return state;
  dropPendingLink();
  const { prompt: _prompt, ...rest } = params;
  const routes = state.routes.slice();
  routes[index] = { ...route, params: rest };
  const nextState = { ...state, routes };

  const environmentId = firstString(params.environmentId);
  const threadId = firstString(params.threadId);
  if (environmentId === null || threadId === null) return nextState;
  const parsed = parseThreadLinkPrompt(search, m);
  if (!parsed.ok) {
    Dialog.alert(m(msg("Could not open link")), parsed.error);
    return nextState;
  }
  if (parsed.value !== null) {
    pendingLink = {
      ref: { environmentId, threadId },
      prompt: parsed.value,
    };
  }
  return nextState;
}

export function resolvePendingThreadPromptLink(state: NavigationState | undefined): void {
  if (pendingLink === null) return;
  const { ref } = pendingLink;
  const rowKey = threadKey(ref.environmentId, ref.threadId);
  const conversation = solus.openConversation(ref.environmentId, ref.threadId);
  const step = stepPendingPromptLink(pendingLink, {
    screenOnStack:
      findStackRoute(
        state,
        "Thread",
        (params) =>
          firstString(params?.environmentId) === ref.environmentId &&
          firstString(params?.threadId) === ref.threadId,
      ) !== undefined,
    ready:
      solus.sessionList.row(rowKey) !== undefined ||
      conversation?.controller.phase.kind === "ready",
  });
  if (step.pending === null) dropPendingLink();
  if (step.resolve !== null) {
    const { prompt } = step.resolve;
    void applyLinkedPromptToThreadDraft(
      scopedThreadKey(ref.environmentId, ref.threadId),
      prompt,
      promptLinkNotice({ hiddenCharacters: prompt.hiddenCharacters }),
    );
  } else if (step.pending !== null) {
    stopWaitingForRow ??= solus.sessionList.rowChanges.subscribe(rowKey, () => {
      if (solus.sessionList.row(rowKey) !== undefined) {
        resolvePendingThreadPromptLink(rootNavigationRef.getRootState());
      }
    });
    if (conversation !== null) {
      stopWaitingForConversation ??= conversation.meta.subscribe(() => {
        if (conversation.controller.phase.kind === "ready") {
          resolvePendingThreadPromptLink(rootNavigationRef.getRootState());
        }
      });
    }
  }
}

function dropPendingLink(): void {
  pendingLink = null;
  stopWaitingForRow?.();
  stopWaitingForRow = null;
  stopWaitingForConversation?.();
  stopWaitingForConversation = null;
}
