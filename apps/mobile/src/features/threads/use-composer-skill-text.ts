import { NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
import type { AgentId } from "@solus/contracts/types";
import { readSkillText, type ComposerSkill } from "@solus/client-core/composer-skills";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { selectSessionFolders } from "@solus-mobile/features/conversation/meta-answers";
import { replaceTextRange, type ComposerTrigger } from "@solus-mobile/lib/shared/composerTrigger";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, type RefObject } from "react";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import * as Dialog from "../../components/ui/Dialog";
import { assistantCitationDraftWithinLimit } from "../../lib/composerContext";
import { solus } from "../../runtime";
import {
  getComposerDraftSnapshot,
  isComposerContextImporting,
  readComposerDraftCaret,
  rememberComposerDraftSelection,
  setComposerContextImporting,
  startComposerDraftOperation,
  useComposerContextImporting,
} from "./composer-drafts";
import { hostReadScope, useHostReadScope } from "./session-screen-answers";

export function useComposerSkillText(
  hostId: string,
  store: ConversationStore,
  provider: AgentId,
  ownerKey: string | null,
  trigger: ComposerTrigger | null,
  editor: RefObject<ComposerEditorHandle | null>,
  onChange: (text: string) => void,
) {
  const gt = useGT();
  const scope = useHostReadScope(hostId);
  const folders = useConversationMeta(store, selectSessionFolders);
  const importing = useComposerContextImporting(ownerKey);
  const context = trigger?.kind === "skill-text" && ownerKey &&
    solus.connections.may(hostId, "host.use") && solus.connections.may(hostId, "host.files.read")
    ? store.controller.context() : null;
  if (context) {
    context.session.provider = provider;
    if (!context.session.workingDirectory || context.session.workingDirectory === "~") {
      context.session.workingDirectory = NEW_CHAT_DIRECTORY;
      context.session.projectPath = NEW_CHAT_DIRECTORY;
    }
  }
  const skills = solus.conversationResources.localSkills;
  const key = context ? skills.key(hostId, {
    context,
    folders: folders.filter(folder => folder.granted).map(folder => folder.path),
  }) : null;
  const list = useHostQuery(skills, key);
  const pending = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => pending.current?.(), [ownerKey, store, scope, key]);

  async function insert(skill: ComposerSkill) {
    const connection = solus.connections.existing(hostId);
    if (!ownerKey || !trigger || !context || !connection || isComposerContextImporting(ownerKey) ||
      !list.data?.includes(skill) || scope !== hostReadScope(hostId)) return;
    const draft = getComposerDraftSnapshot(ownerKey);
    const { rangeStart, rangeEnd } = trigger;
    if (draft.text.slice(rangeStart, rangeEnd) !== `:${trigger.query}`) return;
    const { questions, permissions } = store.metaSnapshotOf();
    const operation = startComposerDraftOperation(ownerKey);
    const finish = () => {
      if (pending.current !== finish) return;
      pending.current = null;
      operation.finish();
      setComposerContextImporting(ownerKey, false);
    };
    pending.current = finish;
    operation.signal.addEventListener("abort", finish, { once: true });
    setComposerContextImporting(ownerKey, true);
    const current = () => {
      const caret = readComposerDraftCaret(ownerKey);
      const meta = store.metaSnapshotOf();
      return pending.current === finish && scope === hostReadScope(hostId) &&
        connection === solus.connections.existing(hostId) && draft === getComposerDraftSnapshot(ownerKey) &&
        meta.questions === questions && meta.permissions === permissions &&
        caret.start === rangeEnd && caret.end === rangeEnd;
    };
    try {
      await editor.current?.flushPendingInput();
      if (!current()) return;
      const text = await readSkillText(connection.api, context, skill);
      if (!current()) return;
      if (!text) {
        Dialog.alert(gt("Could not read the skill instructions."));
        return;
      }
      const result = replaceTextRange(draft.text, rangeStart, rangeEnd, text);
      if (!assistantCitationDraftWithinLimit(result.text)) {
        Dialog.alert(gt("The skill instructions would make this message too long."));
        return;
      }
      rememberComposerDraftSelection(ownerKey, result.text, { start: result.cursor, end: result.cursor });
      onChange(result.text);
    } catch {
      if (current()) Dialog.alert(gt("Could not insert the skill instructions."));
    } finally {
      finish();
    }
  }

  return {
    skills: importing || list.isPending || list.error ? [] : list.data ?? [],
    isLoading: list.isPending,
    error: list.error ? gt("Could not load skills from this host.") : null,
    insert,
  };
}
