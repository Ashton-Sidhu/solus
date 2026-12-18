import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import {
  selectAgents,
  selectIsBusy,
  selectModel,
  selectProvider,
  selectQueueLength,
  selectTitle,
  selectWorkingDirectory,
} from "@solus-mobile/features/conversation/meta-answers";
import { acceptsAudio } from "@solus/contracts/provider-instance-models";
import type { AttachRecording } from "../voice-input/voice-types";
import { modelLabel } from "@solus-mobile/features/conversation/lib/run-settings";
import { useListened } from "@solus-mobile/app/app-context";
import { stepReasoningEffort } from "@solus/client-core/reasoning-effort";
import { keptQueuedEditAttachments, selectQueuedRunModel, type QueuedRunEdit } from "./queued-edit";
import { DraftImageEditor } from "./DraftImageEditor";
import { useDraftImageEdit, type SaveHostDraftImage } from "./useDraftImageEdit";
import { ConnectToSendButton } from "./ConnectToSendButton";
import { solus } from "../../runtime";
import * as Dialog from "../../components/ui/Dialog";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { replaceTextSelection } from "@solus-mobile/lib/client/textPaste";
import { detectPastedSecrets, pastedSecretReference } from "@solus/contracts/pasted-secrets";
import { pastedKeys } from "@solus-mobile/features/composer/pasted-keys";
import { PastedKeysRow } from "./PastedKeysRow";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@solus-mobile/lib/client/contracts/chatAttachment";
import { isUsageLimitsCommand } from "@solus-mobile/lib/shared/usageLimits";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { memo, use, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { PromptTourAnchor } from "../onboarding/WorkspaceTour";
import { Keyboard, Platform, View } from "react-native";
import { composerImageGallery } from "../../lib/composerImageGallery";
import { filePreviewGallery } from "../../lib/filePreviewGallery";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import Animated from "react-native-reanimated";
import { AnimatedComposerSection } from "./AnimatedComposerSection";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  getComposerDraftSnapshot,
  readComposerDraftCaret,
  rememberComposerDraftSelection,
  setComposerDraftText,
  useComposerContextImporting,
  useComposerDraftField,
  useComposerDraftResetGeneration,
  useComposerDraftText,
  waitForComposerContext,
} from "./composer-drafts";
import type { ComposerDocumentAttachment } from "../../lib/composerContext";

import { AppText as Text } from "../../components/ui/AppText";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import {
  ComposerAttachmentStrip,
} from "../../components/ComposerAttachmentStrip";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { DraftComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import {
  COMPOSER_BOTTOM_GUTTER,
  COMPOSER_CONTENT_INSET,
  ComposerSurface,
  INLINE_EDITOR_MIN_WIDTH,
  useComposerChrome,
  useCompactComposerEditor,
} from "../../components/ComposerSurface";
import { fileRoutePathSegments } from "../files/filePath";
import {
  ComposerActionButton,
  ComposerInlineControl,
  ComposerToolbarRow,
} from "../../components/ComposerToolbar";
import { formatTokens } from "@solus-mobile/lib/shared/usageFormat";
import { ComposerModelControl } from "../../components/ComposerModelControl";
import {
  composerStripAttachments,
  type DraftComposerAttachment,
  type DraftComposerFileAttachment,
} from "../../lib/composerImages";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import { Menu } from "../../components/ui/Menu";
import {
  composerRunsDraftLocally,
  type ActiveTurnComposerAction,
} from "@solus-mobile/lib/client/state/composerDispatch";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  resolveComposerSendPresentation,
  type ComposerSendPresentation,
} from "./composerSendPresentation";
import { useSubmitAfterNativeImages, type PickComposerMedia } from "./useSubmitAfterNativeImages";
import { ComposerCommandMenu } from "./ComposerCommandPopover";
import { ComposerQueuedEditAttachments } from "./ComposerQueuedEdit";
import { useUsageLimitsOffered } from "./ComposerUsageLimits";
import { useHostReadScope } from "./session-screen-answers";
import type { HostConnectionPhase } from "./floating-working-status";
import {
  ComposerDictationCancelAction,
  ComposerDictationDraftContent,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import type { ExistingThreadSettingsRouteParams } from "./ThreadSettingsSheet";
import {
  useThreadSettingsSheetPresentation,
  type NavigationWithFinishTransitioning,
} from "./use-thread-settings-sheet-presentation";

export const COMPOSER_COLLAPSED_CHROME = 60;
export const THREAD_COMPOSER_BOTTOM_GUTTER = COMPOSER_BOTTOM_GUTTER;

const selectReasoningEffort = (meta: ConversationMeta) => meta.run.reasoningEffort;
const selectFastMode = (meta: ConversationMeta) => meta.run.fastMode;

export interface ThreadComposerProps {
  readonly store: ConversationStore;
  readonly hostId: string;
  readonly sessionId: string;
  readonly isDraft?: boolean;
  readonly canOperateThread: boolean;
  readonly placeholder: string;
  readonly contentMaxWidth?: number;
  readonly draftControls?: ReactNode;
  readonly bottomInset?: number;
  readonly connectionState: HostConnectionPhase;
  readonly hasCompactableConversation: boolean;
  readonly compactBeforeSend?: {
    readonly tokens: number;
    readonly keepFullHistory: boolean;
    readonly toggleKeepFullHistory: () => void;
  } | null;
  readonly offersSideChat?: boolean;
  readonly redirectsApproval: boolean;
  readonly canStopThread: boolean;
  readonly sendBlockedReason?: string | null;
  readonly connectToSend?: {
    readonly provider: import("@solus/contracts/seats").SeatProvider;
    readonly label: string;
    readonly onPress: () => void;
  } | null;
  readonly interactionLocked?: boolean;
  readonly draftKey?: string;
  readonly queuedEdit?: {
    readonly edit: QueuedRunEdit;
    readonly saving: boolean;
    readonly onRemoveExistingAttachment: (attachmentId: string) => void;
  } | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly hidden: boolean;
  readonly editorRef?: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly hostAttachmentCount?: number;
  readonly hostMedia?: readonly DraftComposerAttachment[];
  readonly onPickDraftMedia: PickComposerMedia;
  readonly onAttachRecording?: AttachRecording;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>, onPreviewReady: () => void) => Promise<boolean>;
  readonly onSecurePastedKey: (value: string) => Promise<string>;
  readonly onSaveHostDraftImage?: SaveHostDraftImage;
  readonly onRetryHostAttachment?: (attachmentId: string) => void;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  readonly onResumeQueue: (() => Promise<void>) | null;
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
    advance?: boolean,
  ) => Promise<string | null>;
  readonly onShowUsageLimits: () => void;
  readonly onHeightChange?: (height: number) => void;
  readonly onEditorFocusChange?: (focused: boolean) => void;
}

const FOLLOW_UP_ACTION_LABEL = {
  queue: msg("Queue", { $context: "verb, send after the current turn" }),
  steer: msg("Steer now"),
  restart: msg("Restart turn"),
} as const;

const FOLLOW_UP_ACTION_SUBTITLE = {
  queue: msg("Run after the current turn"),
  steer: msg("Interrupt what the agent is doing"),
  restart: msg("Start the turn over with this message"),
} as const;

function SendActionButton(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  readonly onSendAndNext?: (() => void) | undefined;
  readonly presentation: ComposerSendPresentation;
  readonly disabled: boolean;
  readonly onSend: (followUp?: ActiveTurnComposerAction) => void;
}) {
  const { presentation } = props;
  const gt = useGT();
  const m = useMessages();
  const button = (
    <ComposerActionButton
      accessibilityLabel={props.accessibilityLabel}
      size={props.size}
      icon={presentation.icon}
      variant="primary"
      disabled={props.disabled}
      onPress={() => props.onSend()}
    />
  );
  if (props.onSendAndNext && !props.disabled) {
    return (
      <Menu accessibilityLabel={gt("Choose how to send this message")} shouldOpenOnLongPress
        actions={[{ id: "next", title: gt("Send and open next session") }]}
        onPressAction={props.onSendAndNext}>
        {button}
      </Menu>
    );
  }
  if (!presentation.offersFollowUpChoice || presentation.action === null || props.disabled) {
    return button;
  }
  const actions = [presentation.action, presentation.alternate].filter(
    (action): action is ActiveTurnComposerAction => action !== null,
  );
  return (
    <Menu
      accessibilityLabel={gt("Choose how to send this message")}
      shouldOpenOnLongPress
      actions={actions.map((action) => ({
        id: action,
        title: m(FOLLOW_UP_ACTION_LABEL[action]),
        subtitle: m(FOLLOW_UP_ACTION_SUBTITLE[action]),
        state: action === presentation.action ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) =>
        props.onSend(nativeEvent.event as ActiveTurnComposerAction)
      }
    >
      {button}
    </Menu>
  );
}

export const ThreadComposer = memo(function ThreadComposer(props: ThreadComposerProps) {
  const gt = useGT();
  const messages = useMessages();
  const { store, hostId, sessionId } = props;
  const sessionProvider = useConversationMeta(store, selectProvider);
  const sessionModel = useConversationMeta(store, selectModel);
  const sessionReasoningEffort = useConversationMeta(store, selectReasoningEffort);
  const sessionFastMode = useConversationMeta(store, selectFastMode);
  const agents = useConversationMeta(store, selectAgents);
  const title = useConversationMeta(store, selectTitle);
  const projectCwd = useConversationMeta(store, selectWorkingDirectory);
  const activeThreadBusy = useConversationMeta(store, selectIsBusy);
  const queueCount = useConversationMeta(store, selectQueueLength);
  const mayUseHost = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.use"),
  );
  const { themeVariables: materialTheme } = useAppearancePreferences();
  const composerPanel = materialTheme["--color-composer-panel"];
  const navigation = useNavigation();
  const foregroundColor = useUniwindTheme()["--color-foreground"];
  const bodyText = useComposerTextRole();
  const fallbackInputRef = useRef<ComposerEditorHandle>(null);
  const inputRef = props.editorRef ?? fallbackInputRef;
  const [isFocused, setIsFocused] = useState(false);
  const [animatedOwnerKey, setAnimatedOwnerKey] = useState<string | null>(null);
  const settingsRoutePresentedRef = useRef(false);
  const settingsSheetPresentation = useThreadSettingsSheetPresentation({
    editorRef: inputRef,
    onPresent: () => {
      if (settingsRoutePresentedRef.current) return;
      settingsRoutePresentedRef.current = true;
      navigation.dispatch(
        StackActions.push(props.isDraft ? "NewTaskThreadSettings" : "ThreadSettingsSheet", {
          environmentId: hostId,
          threadId: sessionId,
          draftKey: composerDraftKey,
        } satisfies ExistingThreadSettingsRouteParams),
      );
    },
  });
  const disposeSettingsSheetPresentation = useEffectEvent(settingsSheetPresentation.dispose);
  const wasExpandedBeforePreviewRef = useRef(false);
  const inFlightThreadIdsRef = useRef(new Set<string>());

  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const composerOwnerKey = scopedThreadKey(hostId, sessionId);
  const composerDraftKey = props.draftKey ?? composerOwnerKey;
  const readResetGeneration = useComposerDraftResetGeneration(composerDraftKey);
  const draftAttachments = useComposerDraftField(composerDraftKey, "attachments");
  const draftContext = useComposerDraftField(composerDraftKey, "context");
  const hasDraftText = useComposerDraftText(composerDraftKey, (text) => text.trim().length > 0);
  const startsDraftText = useComposerDraftText(composerDraftKey, (text) => text.length > 0);
  const queuedEdit = props.queuedEdit ?? null;
  const editedModel = queuedEdit?.edit.hostModelSelection ?? queuedEdit?.edit.hostInitialModel;
  const shownProvider = editedModel?.provider ?? sessionProvider;
  const keptAttachments = queuedEdit && keptQueuedEditAttachments(queuedEdit.edit, draftContext);
  const hasContent =
    (props.hostAttachmentCount ?? 0) > 0 ||
    hasDraftText ||
    draftAttachments.length > 0 ||
    (keptAttachments?.length ?? 0) > 0;
  const showStopAction = !hasContent && props.canStopThread && queuedEdit === null;
  const onResumeQueue = props.onResumeQueue;
  const [resumingQueue, setResumingQueue] = useState(false);
  const showResumeAction =
    !hasContent && !showStopAction && queuedEdit === null && onResumeQueue !== null;
  const handleResumeQueue = async () => {
    if (resumingQueue || onResumeQueue === null) return;
    setResumingQueue(true);
    await onResumeQueue();
    setResumingQueue(false);
  };

  const stripAttachments = [
    ...(props.hostMedia ?? []),
    ...composerStripAttachments(draftAttachments),
  ];
  const openDraftDocument = (attachment: ComposerDocumentAttachment, hostUploadId?: string) => {
    Keyboard.dismiss();
    navigation.navigate(props.isDraft ? "NewTaskAttachment" : "ThreadAttachment", {
      environmentId: hostId,
      threadId: sessionId,
      attachmentId: attachment.attachmentId,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: String(attachment.sizeBytes),
      ...(hostUploadId ? { hostUploadId } : { draftKey: composerDraftKey }),
    });
  };
  const { onSendMessage, onChangeDraftMessage, onShowUsageLimits } = props;
  const usageLimitsOffered = useUsageLimitsOffered(hostId, shownProvider);
  const draftRunsLocally = useComposerDraftText(composerDraftKey, (text) =>
    composerRunsDraftLocally({
      text,
      holdsOnlyText: draftAttachments.length === 0,
      sideChat: !props.redirectsApproval,
      usageLimits: usageLimitsOffered,
      codexFeedback: false,
      freshSession: false,
    }),
  );
  const sendPresentation = resolveComposerSendPresentation(
    {
      editingQueuedMessage: queuedEdit !== null,
      running: activeThreadBusy && !draftRunsLocally,
      canSteer: props.canSteerActiveTurn,
      followUpBehavior: props.followUpBehavior,
      deliveryDeferred:
        !draftRunsLocally && (props.connectionState !== "connected" || queueCount > 0),
    },
    messages,
  );
  const sendLabel = sendPresentation.label;

  const attachRecording = props.onAttachRecording && props.canOperateThread && !props.redirectsApproval &&
    mayUseHost && store.controller.mayAttachAudio && acceptsAudio(
      agents?.find((agent) => agent.id === shownProvider),
      editedModel ? editedModel.modelConfig.modelId : sessionModel,
    ) ? props.onAttachRecording : undefined;
  const blocked = props.interactionLocked === true || queuedEdit?.saving === true;
  const voiceInput = useVoiceInputController({
    attachRecording,
    disabled: blocked,
    readResetGeneration,
    flushDraft: async () => {
      await inputRef.current?.flushPendingInput();
      await waitForComposerContext(composerDraftKey);
    },
    ownerKey: composerDraftKey,
    label: title || gt("Untitled thread"),
    readDraftMessage: () => getComposerDraftSnapshot(composerDraftKey).text,
    selection: { read: () => readComposerDraftCaret(composerDraftKey) },
    hidden: props.hidden,
    onChangeDraftMessage: (text) => setComposerDraftText(composerDraftKey, text),
    onChangeSelection: (selection) =>
      rememberComposerDraftSelection(composerDraftKey, getComposerDraftSnapshot(composerDraftKey).text, selection),
  });
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    messages,
  );
  const isVoiceInputPresented = voicePresentation.statusKind === "active";
  const isExpanded = isFocused || settingsSheetPresentation.keepsComposerExpanded;
  const { usesLargeControls, paddingVertical: surfacePaddingVertical } = useComposerChrome();
  const controlSize = usesLargeControls ? "large" : "regular";
  const compactEditor = useCompactComposerEditor(
    bodyText,
    startsDraftText,
    isFocused || animatedOwnerKey === composerOwnerKey,
    isVoiceInputPresented,
  );
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
  const contextImporting = useComposerContextImporting(composerDraftKey);
  const sendBlockedReason =
    (queuedEdit?.saving === true ? gt("Saving…") : null) ?? props.sendBlockedReason ?? null;
  const nativeImageSubmit = useSubmitAfterNativeImages({
    draftKey: composerDraftKey,
    readResetGeneration,
    blocked: blocked || sendBlockedReason !== null || contextImporting,
    hidden: props.hidden,
    onPasteImages: props.onNativePasteImages,
    onSubmit: (followUp, advance, dictated) => void handleSend(followUp, advance, dictated),
  });

  const isSubmissionLocked = blocked || nativeImageSubmit.waitingForVoice;
  const canDictateAndSend = !attachRecording && (voiceInput.state.phase === "recording" || voiceInput.state.phase === "transcribing");
  const sendBlocked = isSubmissionLocked || sendBlockedReason !== null || contextImporting || voiceInput.state.phase === "preparing" || (attachRecording && voiceInput.blocksSubmission) || voiceInput.state.phase === "saving";
  const canSend =
    (props.canOperateThread || props.connectionState !== "connected") &&
    (hasContent || canDictateAndSend) && !sendBlocked;

  useEffect(() => () => disposeSettingsSheetPresentation(), []);

  const onPressPreview = (source: FilePreviewSource) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewVideo(null);
    setPreviewFile(
      (current) =>
        current ?? {
          ...source,
          gallery: filePreviewGallery(
            source,
            composerImageGallery([...(props.hostMedia ?? []), ...draftAttachments]),
          ),
        },
    );
  };

  const closePreview = () => {
    setPreviewFile(null);
    setPreviewVideo(null);
    if (wasExpandedBeforePreviewRef.current) {
      setTimeout(() => {
        if (navigation.isFocused()) inputRef.current?.focus();
      }, 100);
    }
  };

  const imageEdit = useDraftImageEdit({
    draftKey: composerDraftKey,
    scope: useHostReadScope(hostId),
    hostMedia: props.hostMedia,
    saveHostImage: props.onSaveHostDraftImage,
    onClose: closePreview,
  });
  const annotateImage = isSubmissionLocked ? undefined : {
    canEdit: imageEdit.canEdit,
    open: (attachment: Parameters<typeof imageEdit.open>[0]) => {
      wasExpandedBeforePreviewRef.current = isFocused;
      Keyboard.dismiss();
      imageEdit.open(attachment);
    },
  };

  const onPressVideo = (attachment: DraftComposerFileAttachment, sourceIdentifier: string) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewFile(null);
    setPreviewVideo((current) => current ?? { type: "local", attachment, sourceIdentifier });
  };

  const onEditorFocusChange = props.onEditorFocusChange;
  const handleFocus = () => {
    setIsFocused(true);
    setAnimatedOwnerKey(composerOwnerKey);
    settingsSheetPresentation.onEditorFocusChange(true);
    onEditorFocusChange?.(true);
  };

  const handleBlur = () => {
    setIsFocused(false);
    settingsSheetPresentation.onEditorFocusChange(false);
    onEditorFocusChange?.(false);
  };
  const appendDraftLines = (lines: string) => {
    const current = getComposerDraftSnapshot(composerDraftKey).text;
    onChangeDraftMessage(current.trim() ? `${current.trimEnd()}\n${lines}` : lines);
  };
  const securePastedKeys = async () => {
    try {
      const saved = await pastedKeys.secure(composerDraftKey, props.onSecurePastedKey);
      if (saved.length) appendDraftLines(saved.map(({ name, file }) => pastedSecretReference(name, file)).join("\n"));
    } catch (error) {
      Dialog.alert(gt("Could not secure the pasted keys"), error instanceof Error ? error.message : undefined);
    }
  };
  const handleSend = async (followUp?: ActiveTurnComposerAction, advance = false, dictated = false) => {
    if (imageEdit.editorProps || props.hidden || sendBlocked) return;
    if (pastedKeys.has(composerDraftKey)) {
      Dialog.alert(gt("Secure or remove the pasted keys before you send."));
      return;
    }
    if (advance && nativeImageSubmit.hasPendingImages()) return;
    if (nativeImageSubmit.deferSend(followUp, advance, canDictateAndSend ? voiceInput.finishForSend : undefined)) return;
    if (
      usageLimitsOffered &&
      isUsageLimitsCommand(getComposerDraftSnapshot(composerDraftKey).text) &&
      draftAttachments.length === 0
    ) {
      onShowUsageLimits();
      onChangeDraftMessage("");
      return;
    }
    const threadKey = composerOwnerKey;
    if (inFlightThreadIdsRef.current.has(threadKey)) return;
    inFlightThreadIdsRef.current.add(threadKey);
    if (!dictated && Platform.OS === "ios") await inputRef.current?.flushPendingInput();
    const draftAtSend = getComposerDraftSnapshot(composerDraftKey);
    const stillSendable = () => {
      const draft = getComposerDraftSnapshot(composerDraftKey);
      return (
        !nativeImageSubmit.hasPendingImages() &&
        draft.text === draftAtSend.text &&
        draft.attachments.length === draftAtSend.attachments.length &&
        draft.attachments.every(
          (attachment, index) => attachment.id === draftAtSend.attachments[index]?.id,
        )
      );
    };
    try {
      await onSendMessage(followUp, stillSendable, advance);
    } catch (error) {
      console.error("[composer] send failed", error);
    } finally {
      inFlightThreadIdsRef.current.delete(threadKey);
    }
  };

  const sendAndNext = !props.isDraft && props.connectionState === "connected" &&
    !activeThreadBusy && !props.redirectsApproval && queueCount === 0 &&
    !props.onResumeQueue && !queuedEdit && !nativeImageSubmit.hasPendingImages()
    ? () => void handleSend(undefined, true)
    : undefined;
  const pendingNativeImageCount = nativeImageSubmit.preparingImageCount;
  const hasEditingAttachments =
    (keptAttachments !== null && keptAttachments.length > 0) ||
    stripAttachments.length > 0 ||
    pendingNativeImageCount > 0;

  const openSettings = () => {
    settingsSheetPresentation.open();
  };

  useFocusEffect(() => {
    if (!settingsRoutePresentedRef.current) {
      return;
    }

    settingsRoutePresentedRef.current = false;
    settingsSheetPresentation.onDismissed();
  });

  useEffect(
    () =>
      (navigation as unknown as NavigationWithFinishTransitioning).addListener(
        "finishTransitioning",
        settingsSheetPresentation.onStackTransitionsFinished,
      ),
    [navigation, settingsSheetPresentation.onStackTransitionsFinished],
  );

  const editingAttachments = hasEditingAttachments ? (
    <>
      {queuedEdit !== null && keptAttachments && keptAttachments.length > 0 ? (
        <View className="pb-2.5 pt-2" style={{ paddingHorizontal: COMPOSER_CONTENT_INSET }}>
          <ComposerQueuedEditAttachments
            attachments={keptAttachments}
            disabled={isSubmissionLocked}
            onRemove={queuedEdit.onRemoveExistingAttachment}
          />
        </View>
      ) : null}
      {stripAttachments.length > 0 || pendingNativeImageCount > 0 ? (
        <View className="pb-2.5 pt-2" style={{ paddingHorizontal: COMPOSER_CONTENT_INSET }}>
          <ComposerAttachmentStrip
            environmentId={hostId}
            attachments={stripAttachments}
            pendingImageCount={pendingNativeImageCount}
            pendingImageUris={nativeImageSubmit.preparingImageUris}
            onRetryHostAttachment={isSubmissionLocked ? undefined : props.onRetryHostAttachment}
            onRemove={isSubmissionLocked ? () => undefined : props.onRemoveDraftImage}
            annotateImage={annotateImage}
            onPressPreview={isSubmissionLocked ? undefined : onPressPreview}
            onPressVideo={isSubmissionLocked ? undefined : onPressVideo}
            onPressDocument={
              isSubmissionLocked
                ? undefined
                : (attachment) => {
                    const hostFile = props.hostMedia?.includes(attachment) && attachment.uploadedAttachmentId;
                    openDraftDocument({
                      attachmentId: hostFile || attachment.id,
                      name: attachment.name,
                      mimeType: attachment.mimeType,
                      sizeBytes: attachment.sizeBytes,
                    }, hostFile ? attachment.id : undefined);
                  }
            }
          />
        </View>
      ) : null}
    </>
  ) : null;

  const adjustEffort = (step: -1 | 1) => {
    const { controller } = store;
    if (!controller.mayDrive || isSubmissionLocked || props.hidden || controller.policy.providerDenial(shownProvider)) return;
    const agent = agents?.find((entry) => entry.id === shownProvider);
    if (!agent) return;
    const model = (editedModel ? editedModel.modelConfig.modelId : sessionModel) ?? agent.defaultModel;
    if (controller.policy.modelDenial(shownProvider, model)) return;
    const next = stepReasoningEffort(agent, model, editedModel?.modelConfig.reasoningEffort ?? sessionReasoningEffort, step);
    if (!next) return;
    if (!queuedEdit) controller.updateRun({ reasoningEffort: next });
    else if (editedModel) selectQueuedRunModel(composerOwnerKey, composerDraftKey, {
      provider: shownProvider,
      modelConfig: { ...editedModel.modelConfig, reasoningEffort: next },
    });
  };

  const stopAction = showStopAction ? (
    <ComposerActionButton
      size={controlSize}
      accessibilityLabel={gt("Stop agent")}
      icon="stop.fill"
      variant="danger"
      disabled={!props.canOperateThread}
      onPress={props.onStopThread}
    />
  ) : null;

  const modelControl = (
    <View className={compactEditor.isExpanded ? "min-w-0 shrink" : "shrink-0"}>
      <ComposerModelControl
        size={controlSize}
        provider={shownProvider}
        model={editedModel ? editedModel.modelConfig.modelId : sessionModel}
        label={modelLabel(
          shownProvider,
          editedModel ? editedModel.modelConfig.modelId : sessionModel,
          agents?.find((agent) => agent.id === shownProvider),
        )}
        reasoningEffort={editedModel?.modelConfig.reasoningEffort ?? sessionReasoningEffort}
        fastMode={editedModel?.modelConfig.fastMode ?? sessionFastMode}
        surfaceColor={composerPanel}
        iconOnly={!compactEditor.isExpanded}
        onPress={openSettings}
      />
    </View>
  );

  const compactBeforeSend =
    props.compactBeforeSend && !showResumeAction && queuedEdit === null
      ? props.compactBeforeSend
      : null;
  const compactTokens = compactBeforeSend ? formatTokens(compactBeforeSend.tokens) : null;
  const compactControl =
    compactBeforeSend && compactTokens !== null ? (
      <ComposerInlineControl
        size={controlSize}
        icon="arrow.down.right.and.arrow.up.left"
        label={compactTokens}
        selected={!compactBeforeSend.keepFullHistory}
        showChevron={false}
        disabled={!props.canOperateThread}
        accessibilityLabel={
          compactBeforeSend.keepFullHistory
            ? gt("Next send keeps all {tokens} tokens of history", { tokens: compactTokens })
            : gt("Next send compacts {tokens} tokens of history first", { tokens: compactTokens })
        }
        accessibilityHint={
          compactBeforeSend.keepFullHistory ? gt("Compacts first") : gt("Keeps the full history")
        }
        onPress={compactBeforeSend.toggleKeepFullHistory}
      />
    ) : null;

  return (
    <Animated.View
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      className="px-[12px]"
      style={{
        paddingTop: 6,
        paddingBottom: (props.bottomInset ?? 0) + THREAD_COMPOSER_BOTTOM_GUTTER,
        backgroundColor:
          Platform.OS === "android" ? themeColorWithAlpha(composerPanel, 1) : undefined,
      }}
    >
      { }
      <View
        className={
          Platform.OS === "android"
            ? "hidden"
            : "absolute inset-0 bg-linear-to-b from-screen/0 via-screen/60 to-screen/90"
        }
        pointerEvents="none"
      />
      <Animated.View
        className="relative w-full self-center"
        style={{ maxWidth: props.contentMaxWidth }}
      >
        <AnimatedComposerSection open={Boolean(props.draftControls)} initialHeight={42}>
          {props.draftControls}
        </AnimatedComposerSection>
        <ComposerCommandMenu
          ownerKey={composerDraftKey}
          provider={shownProvider}
          editor={inputRef}
          enabled={!props.hidden}
          hostId={hostId}
          sessionId={props.isDraft ? null : sessionId}
          store={store}
          offersUsageLimits={usageLimitsOffered && draftAttachments.length === 0}
          offersSideChat={props.offersSideChat === true}
          onChangeDraftMessage={onChangeDraftMessage}
          onUsageLimits={onShowUsageLimits}
          onOpenModelPicker={settingsSheetPresentation.open}
          hidden={isSubmissionLocked}
        />

        <ComposerSurface
          animateLayout={false}
          style={{
            borderRadius: usesLargeControls ? 31 : 27,
            borderCurve: "circular",
            overflow: "hidden",
            paddingVertical: surfacePaddingVertical,
          }}
        >
          <ComposerDictationError
            error={voiceInput.state.phase === "error" ? voiceInput.state.error : null}
            onDismiss={voiceInput.cancel}
          />
          <PastedKeysRow
            ownerKey={composerDraftKey}
            onSecure={() => void securePastedKeys()}
            onPasteAsText={(keyId) => {
              const key = pastedKeys.remove(composerDraftKey, keyId);
              if (key) appendDraftLines(key.text);
            }}
          />
          <AnimatedComposerSection open={hasEditingAttachments} initialHeight={90}>
            {editingAttachments}
          </AnimatedComposerSection>
          <View ref={use(PromptTourAnchor)} collapsable={false} onLayout={compactEditor.onRowLayout}>
            <ComposerDictationDraftContent
              className="flex-row items-end"
              compact
              hidden={compactEditor.hideDraftRow}
            >
              {!compactEditor.hideDraftControls && (
                <ComposerAttachmentButton
                  size={controlSize}
                  disabled={isSubmissionLocked}
                  supportsFiles
                  onPickMedia={(source) => nativeImageSubmit.pickMedia(props.onPickDraftMedia, source)}
                  onPickFiles={props.onPickDraftFiles}
                />
              )}
              <Animated.View
                className="min-w-0 flex-1"
                onLayout={compactEditor.onEditorLayout}
                style={[
                  {
                    minWidth:
                      compactEditor.isExpanded || compactControl !== null
                        ? 0
                        : INLINE_EDITOR_MIN_WIDTH,
                  },
                  compactEditor.containerStyle,
                  compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                ]}
              ></Animated.View>
              { }
              <Animated.View style={compactEditor.editorStyle}>
                <DraftComposerEditor
                  hidden={props.hidden}
                  onEffortStep={adjustEffort}
                  draftKey={composerDraftKey}
                  environmentId={hostId}
                  onOpenMention={(path) => {
                    Keyboard.dismiss();
                    if (props.isDraft) {
                      navigation.navigate("NewTaskFile", {
                        environmentId: hostId,
                        cwd: projectCwd,
                        path: fileRoutePathSegments(path),
                      });
                    } else {
                      navigation.navigate("ThreadFile", {
                        environmentId: hostId,
                        threadId: sessionId,
                        path: fileRoutePathSegments(path),
                      });
                    }
                  }}
                  onOpenAttachment={openDraftDocument}
                  chipsInert={!isExpanded}
                  onInertChipPress={() => inputRef.current?.focus()}
                  ref={inputRef}
                  multiline
                  editable={!nativeImageSubmit.waitingForVoice}
                  readOnly={blocked || voiceInput.freezesEditor}
                  onChangeText={(text) => {
                    if (!blocked) setComposerDraftText(composerDraftKey, text);
                  }}
                  onPastedKeys={(secrets) => pastedKeys.add(composerDraftKey, secrets)}
                  onPasteImages={(uris, reservedCount = 0) => {
                    if (blocked || (nativeImageSubmit.waitingForVoice && !reservedCount)) {
                      nativeImageSubmit.adjustImageReservations(-reservedCount);
                      return;
                    }
                    void nativeImageSubmit.pasteImages(uris, reservedCount);
                  }}
                  onPasteImagesPending={nativeImageSubmit.adjustImageReservations}
                  onPasteText={(paste) => {
                    if (blocked) return;
                    const wouldExceedInputLimit =
                      paste.value.length -
                        Math.max(0, paste.selection.end - paste.selection.start) +
                        paste.text.length >
                      PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
                    if (wouldExceedInputLimit) {
                      nativeImageSubmit.cancelSend();
                      Dialog.alert(
                        gt("Pasted text is too large for this message"),
                        gt("Remove some text or an attachment, then paste again."),
                      );
                      return;
                    }
                    const found = detectPastedSecrets(paste.text);
                    if (found) pastedKeys.add(composerDraftKey, found.secrets);
                    const insertion = replaceTextSelection({
                      value: paste.value,
                      selection: paste.selection,
                      text: found ? found.text : paste.text,
                    });
                    props.onChangeDraftMessage(insertion.value);
                    rememberComposerDraftSelection(composerDraftKey, insertion.value, {
                      start: insertion.cursor,
                      end: insertion.cursor,
                    });
                  }}
                  placeholder={props.placeholder}
                  onFocus={handleFocus}
                  onBlur={handleBlur}
                  onSubmit={(alternate) =>
                    void handleSend(
                      alternate && sendPresentation.alternate !== null
                        ? sendPresentation.alternate
                        : undefined,
                    )
                  }
                  submitTitle={sendPresentation.label}
                  alternateSubmitTitle={
                    sendPresentation.alternate === null
                      ? sendPresentation.label
                      : FOLLOW_UP_ACTION_LABEL[sendPresentation.alternate]
                  }
                  {...compactEditor.editorProps}
                  textStyle={{
                    ...bodyText,
                    color: foregroundColor,
                  }}
                />
              </Animated.View>
              <View
                className="min-w-0 shrink flex-row items-center"
                style={compactEditor.controlsStyle}
              >
                <Animated.View
                  key={compactEditor.isExpanded ? "expanded" : "compact"}
                  className="min-w-0 shrink flex-row items-center"
                  entering={compactEditor.toolbarControlsEntering}
                >
                  {compactControl}
                  {modelControl}
                </Animated.View>
                <ComposerDictationStartAction
                  ref={dictationStartRef}
                  rawAudio={!!attachRecording}
                  size={controlSize}
                  state={voiceInput.state}
                  isAvailable={!nativeImageSubmit.waitingForVoice && voiceInput.isAvailable}
                  disabled={isSubmissionLocked}
                  onStart={voiceInput.start}
                  onCancel={voiceInput.cancel}
                />
                {nativeImageSubmit.waitingForVoice ? (
                  <ComposerActionButton
                    size={controlSize}
                    accessibilityLabel={gt("Cancel send")}
                    icon="xmark"
                    onPress={nativeImageSubmit.cancelSend}
                  />
                ) : stopAction ? stopAction : showResumeAction ? (
                  <ComposerActionButton
                    size={controlSize}
                    accessibilityLabel={gt("Resume thread")}
                    icon="play"
                    disabled={!props.canOperateThread || resumingQueue}
                    onPress={() => void handleResumeQueue()}
                  />
                ) : props.connectToSend ? (
                  <ConnectToSendButton {...props.connectToSend} />
                ) : (
                  <SendActionButton
                    size={controlSize}
                    accessibilityLabel={sendBlockedReason ?? sendLabel}
                    presentation={sendPresentation}
                    disabled={!canSend}
                    onSendAndNext={sendAndNext}
                    onSend={handleSend}
                  />
                )}
              </View>
            </ComposerDictationDraftContent>
          </View>
          <Animated.View
            accessibilityElementsHidden={!isVoiceInputPresented}
            collapsable={false}
            importantForAccessibility={isVoiceInputPresented ? "auto" : "no-hide-descendants"}
            pointerEvents={isVoiceInputPresented ? "auto" : "none"}
            style={{ position: "absolute", bottom: surfacePaddingVertical, left: 0, right: 0 }}
          >
            <ComposerDictationToolbar
              showsDictation={isVoiceInputPresented}
              visible={isVoiceInputPresented}
              onShown={focusFinish}
              onHidden={focusStart}
            >
              <ComposerToolbarRow
                paddingBottom={0}
                paddingHorizontal={0}
                paddingTop={0}
                style={{ gap: 0 }}
              >
                <ComposerDictationCancelAction
                  size={controlSize}
                  presentation={voicePresentation}
                  onCancel={voiceInput.cancel}
                />
                <ComposerDictationStatus
                  audioLevels={voiceInput.audioLevels}
                  elapsedSeconds={voiceInput.elapsedSeconds}
                  phase={voiceInput.state.phase}
                  presentation={voicePresentation}
                />
                <ComposerDictationPrimaryAction
                  ref={dictationFinishRef}
                  size={controlSize}
                  state={voiceInput.state}
                  presentation={voicePresentation}
                  isAvailable={voiceInput.isAvailable}
                  disabled={isSubmissionLocked}
                  onStart={voiceInput.start}
                  onConfirm={voiceInput.stop}
                  onCancel={voiceInput.cancel}
                />
                {stopAction}
              </ComposerToolbarRow>
            </ComposerDictationToolbar>
          </Animated.View>
        </ComposerSurface>

        {props.connectionState === "connected" && !mayUseHost ? (
          <Text className="pt-2 text-xs text-foreground-muted">
            <T>This connection cannot control this task. You can still edit your draft.</T>
          </Text>
        ) : null}
      </Animated.View>

      <VideoPreviewModal source={previewVideo} onRequestClose={closePreview} />
      <FilePreviewModal source={previewFile} onRequestClose={closePreview} />
      {imageEdit.editorProps ? <DraftImageEditor key={composerDraftKey} {...imageEdit.editorProps} /> : null}
    </Animated.View>
  );
});
