import * as Dialog from "../../components/ui/Dialog";
import type { LinkedPrompt } from "@solus-mobile/lib/shared/promptLinks";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";

import {
  getComposerDraftSnapshot,
  setComposerDraftText,
} from "../threads/composer-drafts";
import { linkedThreadDraftAction } from "./prompt-link-model";

export function showPromptLinkNotice(notice: string): void {
  Dialog.alert(m(msg("Prompt from a link")), notice);
}

export function applyLinkedPromptToThreadDraft(
  draftKey: string,
  prompt: LinkedPrompt,
  notice: string,
): void {
  const action = linkedThreadDraftAction(getComposerDraftSnapshot(draftKey).text, prompt.text);
  if (action !== "ask") {
    if (action === "fill") setComposerDraftText(draftKey, prompt.text);
    showPromptLinkNotice(notice);
    return;
  }
  Dialog.alert(m(msg("Linked prompt ready. Replace draft?")), notice, [
    { text: m(msg("Keep mine")), style: "cancel" },
    {
      text: m(msg("Replace", { $context: "verb, replaces the draft" })),
      onPress: () => setComposerDraftText(draftKey, prompt.text),
    },
  ]);
}
