import type { ComposerMediaSource } from "../../lib/composerMediaLibrary";
import { questionAttachmentDraftKey } from "@solus-mobile/features/composer/question-attachments";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import * as Dialog from "../../components/ui/Dialog";
import { TextInputWrapper } from "expo-paste-input";
import { AppTextInput as TextInput } from "../../components/ui/AppText";
import { useNativePaste } from "../../lib/useNativePaste";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@solus-mobile/lib/client/contracts/chatAttachment";
import { View, type TextInputInstance } from "react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { MAX_ATTACHMENT_UPLOAD_BYTES } from "@solus/contracts/rpc";
import { m } from "../../i18n/messages";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import {
  appendComposerDraftAttachments,
  getComposerDraftSnapshot,
  useComposerDraft,
  removeComposerDraftAttachment,
} from "./composer-drafts";
import { pasteQuestionAttachments, pickQuestionAttachments } from "./question-attachments";

export function QuestionAttachments(props: {
  hostId: string;
  sessionId: string;
  attachmentAccess?: { accountScope: string; canUpload: boolean } | undefined;
  questionId: string;
  itemId: string;
  itemIds: ReadonlyArray<string>;
  disabled: boolean;
  value: string;
  onChangeText: (value: string) => void;
  onInputFocusChange?: ((focused: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const focusedRef = useRef(false);
  const onInputFocusChange = props.onInputFocusChange;
  const pickerScope = useRef<{ active: boolean }>({ active: false });
  useEffect(() => {
    const scope = { active: true };
    pickerScope.current = scope;
    return () => {
      scope.active = false;
    };
  }, []);
  const releaseFocus = useEffectEvent(() => {
    if (focusedRef.current) onInputFocusChange?.(false);
  });
  useEffect(() => () => releaseFocus(), []);
  const inputRef = useRef<TextInputInstance>(null);
  const [initialText] = useState(props.value);
  const nativeText = useRef(props.value);
  useEffect(() => {
    if (props.value !== "" || nativeText.current === "") return;
    nativeText.current = "";
    inputRef.current?.clear();
  }, [props.value]);
  const { hostId, sessionId, attachmentAccess } = props;
  const key = questionAttachmentDraftKey(
    hostId, sessionId, props.questionId, props.itemId, attachmentAccess?.accountScope,
  );
  const draft = useComposerDraft(attachmentAccess ? key : null);
  const append = (attachments: Parameters<typeof appendComposerDraftAttachments>[1]) => {
    const otherCount = props.itemIds.reduce((count, itemId) => {
      const target = questionAttachmentDraftKey(
        hostId,
        sessionId,
        props.questionId,
        itemId,
        attachmentAccess?.accountScope,
      );
      return target === key ? count : count + getComposerDraftSnapshot(target).attachments.length;
    }, 0);
    return appendComposerDraftAttachments(key, attachments, {
      maxAttachments: Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - otherCount),
    });
  };
  const scopeOf = (picker: { active: boolean }) => ({
    draftKey: key,
    isActive: () => picker.active,
    append,
  });
  const paste = useNativePaste((uris) => {
    const scope = pickerScope.current;
    if (props.disabled || !attachmentAccess?.canUpload) return;
    void pasteQuestionAttachments(scopeOf(scope), uris)
      .then(({ error, rejected }) => {
        const problems = [
          ...(error ? [error] : []),
          ...(rejected > 0 ? [gt("Too many attachments.")] : []),
        ];
        if (problems.length) Dialog.alert(gt("Could not paste image"), problems.join("\n\n"));
      })
      .catch((error) =>
        Dialog.alert(
          gt("Could not paste image"),
          errorDisplayMessage(error, m) ?? gt("Try again."),
        ),
      );
  });
  const attachments = draft.attachments;
  const pick = async (kind: ComposerMediaSource | "files") => {
    const scope = pickerScope.current;
    const picked = await settle(() => pickQuestionAttachments(scopeOf(scope), kind, MAX_ATTACHMENT_UPLOAD_BYTES));
    if (!picked.ok) {
      Dialog.alert(gt("Could not attach file"), errorDisplayMessage(picked.error, m) ?? gt("Try again."));
    } else if (picked.value.error || picked.value.rejected > 0) {
      Dialog.alert(gt("Could not attach file"), picked.value.error ?? gt("Too many attachments."));
    }
  };
  return (
    <View className="gap-2">
      <ComposerAttachmentStrip
        attachments={attachments}
        onRemove={(id) => {
          if (!props.disabled) removeComposerDraftAttachment(key, id);
        }}
        onPressPreview={setPreviewFile}
        onPressVideo={(attachment, sourceIdentifier) =>
          setPreviewVideo({ type: "local", attachment, sourceIdentifier })
        }
        onPressDocument={(attachment) =>
          navigation.navigate("ThreadAttachment", {
            environmentId: hostId,
            threadId: sessionId,
            attachmentId: attachment.id,
            name: attachment.name,
            mimeType: attachment.mimeType,
            sizeBytes: String(attachment.sizeBytes),
            draftKey: key,
          })
        }
      />
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
      <VideoPreviewModal source={previewVideo} onRequestClose={() => setPreviewVideo(null)} />
      <View className="flex-row items-center rounded-2xl border border-input-border bg-input">
        <View className="min-w-0 flex-1">
          <TextInputWrapper onPaste={paste}>
            <TextInput
              ref={inputRef}
              defaultValue={initialText}
              editable={!props.disabled}
              onChangeText={(text) => {
                nativeText.current = text;
                props.onChangeText(text);
              }}
              onFocus={() => {
                focusedRef.current = true;
                onInputFocusChange?.(true);
              }}
              onBlur={() => {
                focusedRef.current = false;
                onInputFocusChange?.(false);
              }}
              placeholder={gt("Or type a custom answer")}
              className="min-h-[52px] rounded-none border-0 bg-transparent"
            />
          </TextInputWrapper>
        </View>
        {attachmentAccess?.canUpload ? (
          <ComposerAttachmentButton
            disabled={props.disabled}
            icon="paperclip"
            supportsFiles
            onPickMedia={pick}
            onPickFiles={() => pick("files")}
          />
        ) : null}
      </View>
    </View>
  );
}
