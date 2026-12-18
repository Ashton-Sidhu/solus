import { listEdit, startsOnListItem } from "@solus/client-core/composer-list-edit";
import { HTML_ANCHOR, isComposerCode, restoreComposerLinks } from "@solus/client-core/composer-rich-text";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import * as Dialog from "./ui/Dialog";
import { T, useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { encodeComposerContextFragment } from "@solus-mobile/lib/shared/composerContextClipboard";
import { hasThreadLinks } from "@solus-mobile/lib/shared/threadLinks";
import { collectComposerContextReferences } from "@solus-mobile/features/composer/context-references";
import {
  collectAssistantCitations,
  serializeAssistantCitation,
  withAssistantCitationComment,
} from "@solus-mobile/lib/shared/assistantCitations";
import { AssistantCitationSheet } from "./AssistantCitationSheet";
import { ComposerEditor as NativeComposerEditor } from "../native/T3ComposerEditor";
import type { ComposerEditorProps as NativeComposerEditorProps } from "../native/T3ComposerEditor";
import {
  appendComposerDraftAttachments,
  composerEditHistory,
  readComposerDraftCaret,
  getComposerDraftAfterSelection,
  getComposerDraftSnapshot,
  insertComposerDraftContext,
  insertComposerDraftText,
  isComposerContextImporting,
  rememberComposerDraftSelection,
  setComposerDraftContext,
  setComposerContextImporting,
  startComposerDraftOperation,
  useComposerContextImporting,
  useComposerDraftField,
  useComposerDraftResetGeneration,
  useComposerDraftSelection,
} from "../features/threads/composer-drafts";
import { importComposerContextClipboard } from "../lib/composerContextClipboard";
import { enrichedModelDetails, enrichedModelReference } from "../lib/enrichedLinkPresentation";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { composerEnterBehaviorPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { solus } from "../runtime";
import { takePastedKeys } from "@solus-mobile/features/composer/pasted-keys";
import type { PastedSecretLine } from "@solus/contracts/pasted-secrets";
import { useOpenThreadLink } from "../features/threads/useOpenThreadLink";
import { ComposerContextSheet } from "./ComposerContextSheet";
import { AppText as Text } from "./ui/AppText";
import {
  assistantCitationDraftWithinLimit,
  composerDocumentAttachment,
  composerMentionPath,
  type ComposerDocumentAttachment,
} from "../lib/composerContext";
import { m } from "../i18n/messages";

export type ComposerEditorProps = NativeComposerEditorProps & {
  readonly draftKey?: string | null;
  readonly hidden?: boolean;
  readonly environmentId?: string;
  readonly onOpenMention?: (path: string) => void;
  readonly onOpenAttachment?: (attachment: ComposerDocumentAttachment) => void;
  readonly onPastedKeys?: (secrets: PastedSecretLine[]) => void;
  readonly chipsInert?: boolean;
  readonly onInertChipPress?: () => void;
};

export function DraftComposerEditor(
  props: Omit<ComposerEditorProps, "value" | "selection" | "draftKey"> & { readonly draftKey: string },
) {
  const value = useComposerDraftField(props.draftKey, "text");
  const selection = useComposerDraftSelection(props.draftKey, value) ?? { start: value.length, end: value.length };
  return <ComposerEditor {...props} value={value} selection={selection} />;
}

export function ComposerEditor({
  draftKey,
  hidden,
  environmentId,
  onOpenMention,
  onOpenAttachment,
  chipsInert,
  onInertChipPress,
  onPastedKeys,
  ...props
}: ComposerEditorProps) {
  const gt = useGT();
  const draftContext = useComposerDraftField(draftKey, "context");
  const draftAttachments = useComposerDraftField(draftKey, "attachments");
  const draftProject = useComposerDraftField(draftKey, "project");
  const readResetGeneration = useComposerDraftResetGeneration(draftKey ?? null);
  const preferredEnterBehavior = useDevicePreference(solus.devicePreferences, composerEnterBehaviorPreference);
  const account = useSyncExternalStore(solus.account.changes.subscribe, solus.sessionCache.scope);
  const resetGeneration = readResetGeneration();
  const changeText = (text: string, command?: "undo" | "redo" | "indent" | "outdent") => {
    if (!draftKey) {
      props.onChangeText(text);
      return;
    }
    if (readResetGeneration() !== resetGeneration || solus.sessionCache.scope() !== account) return;
    const snapshot = getComposerDraftSnapshot(draftKey);
    const { edits, context } = composerEditHistory(draftKey, environmentId);
    const before = { text: snapshot.text, ...readComposerDraftCaret(draftKey) };
    if (command) {
      const next = command === "undo" || command === "redo"
        ? edits.move(before, command)
        : listEdit(before.text, before.start, before.end, command === "outdent");
      if (!next) return;
      text = next.text;
      if (command === "indent" || command === "outdent") edits.record(before, text, true);
      rememberComposerDraftSelection(draftKey, text, { start: next.start, end: next.end });
    } else {
      const taken = onPastedKeys ? takePastedKeys(snapshot.text, text) : null;
      if (taken) {
        text = taken.text;
        onPastedKeys?.(taken.secrets);
      }
      edits.record(before, text);
    }
    const restored = context.restore(text, snapshot);
    props.onChangeText(text);
    if (restored.context !== snapshot.context) {
      setComposerDraftContext(draftKey, restored.context);
    }
    if (restored.attachments.length > 0) {
      appendComposerDraftAttachments(draftKey, restored.attachments, { restore: true });
    }
  };
  const [selected, setSelected] = useState<{ source: string; start: number; end: number } | null>(
    null,
  );
  const importing = useComposerContextImporting(draftKey);
  const pasteContext = async (
    clipboard: Parameters<NonNullable<NativeComposerEditorProps["onPasteContext"]>>[0],
  ) => {
    if (
      !draftKey ||
      isComposerContextImporting(draftKey) ||
      props.readOnly ||
      props.editable === false
    )
      return;
    const insertion = { text: clipboard.value, ...clipboard.selection };
    const isRichText =
      !clipboard.fragment &&
      !clipboard.html.includes("data-t3-context-fragment=") &&
      (clipboard.kind !== undefined || HTML_ANCHOR.test(clipboard.html));
    if (isRichText) {
      const inCode = isComposerCode(clipboard.value, clipboard.selection.start, clipboard.selection.end);
      const text = (inCode ? null : restoreComposerLinks(clipboard.text, clipboard.html)) ?? clipboard.text;
      if (inCode || !hasThreadLinks(text)) {
        if (props.onPasteText && clipboard.kind !== "richDrop") props.onPasteText({ ...clipboard, text });
        else insertComposerDraftText(draftKey, text, insertion);
        return;
      }
      clipboard = { ...clipboard, text };
    }
    const operation = startComposerDraftOperation(draftKey);
    const { signal } = operation;
    setComposerContextImporting(draftKey, true);
    let failure: unknown = null;
    try {
      const retained = getComposerDraftAfterSelection(draftKey, insertion);
      const result = await importComposerContextClipboard(
        clipboard,
        retained.attachments.length,
        signal,
        retained.context?.records.length ?? 0,
        environmentId,
        (source, id) =>
          source === environmentId && solus.sessionCache.scope() === account &&
          readResetGeneration() === resetGeneration
            ? composerEditHistory(draftKey, environmentId).context.findAttachment(source, id)
            : undefined,
      );
      if (signal.aborted) return;
      if (!result) {
        if (isRichText && props.onPasteText && clipboard.kind !== "richDrop") props.onPasteText(clipboard);
        else insertComposerDraftText(draftKey, clipboard.text, insertion);
        return;
      }
      if (!insertComposerDraftContext(draftKey, result, insertion)) {
        Dialog.alert(
          gt("Could not paste context"),
          gt("Remove some attachments or context items from the draft, then paste again."),
        );
        return;
      }
      const warnings: string[] = [];
      if (result.failures.length > 0)
        warnings.push(
          gt(
            "Some attachments could not be copied. Reconnect to the source environment and copy them again.",
          ),
        );
      if (result.skippedThreads.length > 0)
        warnings.push(
          gt(
            "{count, plural, one {{titles} is on another machine.} other {{titles} are on another machine.}}",
            {
              count: result.skippedThreads.length,
              titles: result.skippedThreads.map((title) => `"${title}"`).join(", "),
            },
          ),
        );
      if (warnings.length > 0)
        Dialog.alert(
          gt("Some context is unavailable"),
          [...warnings, gt("Those references are marked unavailable.")].join("\n\n"),
        );
    } catch (error) {
      failure = error;
    } finally {
      operation.finish();
      setComposerContextImporting(draftKey, false);
    }
    if (failure !== null && !signal.aborted) {
      const error = failure;
      Dialog.alert(
        gt("Could not paste context"),
        error instanceof Error
          ? (errorDisplayMessage(error, m) ?? error.message)
          : gt("Try copying again."),
      );
    }
  };
  const clipboardFragment =
    environmentId && draftContext
      ? encodeComposerContextFragment({
          version: 1,
          source: { environmentId },
          records: draftContext.records.map((record) => {
            if (!("attachmentId" in record)) return record;
            const attachment = draftAttachments.find((entry) => entry.id === record.attachmentId);
            return {
              ...record,
              attachmentId:
                attachment?.uploadEnvironmentId === environmentId
                  ? (attachment.uploadedAttachmentId ?? record.attachmentId)
                  : record.attachmentId,
            };
          }),
        })
      : "";
  const openThreadLink = useOpenThreadLink(environmentId ?? null);
  const selectedReference = selected
    ? collectComposerContextReferences(selected.source)[0]
    : undefined;
  const selectedCitation = selected
    ? collectAssistantCitations(selected.source)[0]?.citation
    : undefined;
  const selectedSkillName = selected?.source.match(/^\p{Sc}(.+)$/u)?.[1];
  const selectedSkill = selectedSkillName
    ? props.skills?.find((skill) => skill.name === selectedSkillName)
    : undefined;
  const record = draftContext?.records.find(
    (entry) => entry.contextId === selectedReference?.contextId,
  );
  const removeSelected =
    props.readOnly || props.editable === false
      ? undefined
      : () => {
          if (!selected) return;
          if (props.value.slice(selected.start, selected.end) === selected.source) {
            const text = props.value.slice(0, selected.start) + props.value.slice(selected.end);
            if (draftKey)
              rememberComposerDraftSelection(draftKey, text, { start: selected.start, end: selected.start });
            changeText(text);
            props.onSelectionChange?.({ start: selected.start, end: selected.start });
          }
          setSelected(null);
        };
  const commentSelectedCitation =
    props.readOnly || props.editable === false || !selected || !selectedCitation
      ? undefined
      : (comment: string) => {
          if (props.value.slice(selected.start, selected.end) !== selected.source) return;
          const next = serializeAssistantCitation(
            withAssistantCitationComment(selectedCitation, comment),
          );
          const text =
            props.value.slice(0, selected.start) + next + props.value.slice(selected.end);
          if (!assistantCitationDraftWithinLimit(text)) {
            Dialog.alert(
              gt("Could not update quote"),
              gt(
                "This comment would make the message too long to send. Shorten the comment or draft.",
              ),
            );
            return;
          }
          const cursor = selected.start + next.length;
          if (draftKey)
            rememberComposerDraftSelection(draftKey, text, { start: cursor, end: cursor });
          changeText(text);
        };
  return (
    <>
      <NativeComposerEditor
        key={JSON.stringify([account, environmentId, draftKey, resetGeneration, hidden])}
        editMode={draftKey && !props.readOnly && !importing && props.editable !== false
          ? props.selection && startsOnListItem(props.value, props.selection.start) ? "list" : "history"
          : ""}
        onEditCommand={(command) => changeText(props.value, command)}
        {...props}
        enterBehavior={props.enterBehavior ?? preferredEnterBehavior}
        onChangeText={changeText}
        readResetGeneration={readResetGeneration}
        readOnly={props.readOnly || importing}
        onSubmit={importing ? undefined : props.onSubmit}
        clipboardFragment={clipboardFragment ?? undefined}
        onPasteContext={draftKey ? (clipboard) => void pasteContext(clipboard) : undefined}
        context={draftContext}
        onContextPress={(selection) => {
          if (chipsInert) {
            onInertChipPress?.();
            return;
          }
          const path = composerMentionPath(selection.source, draftContext);
          if (path && onOpenMention) {
            onOpenMention(path);
            return;
          }
          const model = enrichedModelReference(selection.source, props.models);
          if (model) {
            Dialog.alert(model.label, enrichedModelDetails(model));
            return;
          }
          const document = composerDocumentAttachment(selection.source, draftContext);
          if (document && onOpenAttachment) {
            onOpenAttachment(document);
            return;
          }
          setSelected(selection);
        }}
        onSelectionChange={(selection) => {
          if (draftKey)
            rememberComposerDraftSelection(
              draftKey,
              getComposerDraftSnapshot(draftKey).text,
              selection,
            );
          props.onSelectionChange?.(selection);
        }}
      />
      {importing ? (
        <Text className="py-2 text-xs text-foreground-muted">
          <T>Copying context…</T>
        </Text>
      ) : null}
      {selectedCitation ? (
        <AssistantCitationSheet
          citation={selectedCitation}
          onClose={() => setSelected(null)}
          onRemove={removeSelected}
          onCommentChange={commentSelectedCitation}
          canChangeComment={
            selected && commentSelectedCitation
              ? (comment) =>
                  assistantCitationDraftWithinLimit(
                    props.value.slice(0, selected.start) +
                      serializeAssistantCitation(
                        withAssistantCitationComment(selectedCitation, comment),
                      ) +
                      props.value.slice(selected.end),
                  )
              : undefined
          }
        />
      ) : null}
      {selected && (selectedReference || selectedSkill) ? (
        <ComposerContextSheet
          label={
            selectedReference?.label ??
            selectedSkill?.displayName ??
            selectedSkill?.name ??
            gt("Skill", { $context: "agent skill" })
          }
          record={
            record ??
            (selectedSkill
              ? {
                  version: 1,
                  kind: "skill",
                  contextId: "skill-preview",
                  label: selectedSkill.name,
                  name: selectedSkill.name,
                }
              : undefined)
          }
          {...(selectedSkill?.description ? { skillDescription: selectedSkill.description } : {})}
          {...(selectedSkill?.path && onOpenMention
            ? {
                onOpenSkill: () => {
                  setSelected(null);
                  onOpenMention(selectedSkill.path!);
                },
              }
            : {})}
          onOpenThread={(thread) => {
            setSelected(null);
            openThreadLink(thread);
          }}
          environmentId={environmentId ?? draftProject?.environmentId}
          projectId={draftProject?.projectId}
          records={draftContext?.records}
          attachments={draftAttachments}
          onClose={() => setSelected(null)}
          onRemove={removeSelected}
        />
      ) : null}
    </>
  );
}
export type {
  ComposerEditorHandle,
  ComposerEditorSelection,
  ComposerTextPaste,
} from "../native/T3ComposerEditor";
