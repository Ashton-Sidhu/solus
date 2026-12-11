import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import {
  selectAgents,
  selectIsBusy,
  selectModel,
  selectProjectRoot,
  selectProvider,
  selectQueueLength,
  selectTitle,
  selectWorkingDirectory,
} from "@solus-mobile/features/conversation/meta-answers";
import { modelLabel } from "@solus-mobile/features/conversation/lib/run-settings";
import { useListened } from "@solus-mobile/app/app-context";
import { keptQueuedEditAttachments, type QueuedRunEdit } from "./queued-edit";
import { DraftImageEditor } from "./DraftImageEditor";
import { useDraftImageEdit, type SaveHostDraftImage } from "./useDraftImageEdit";
import { ConnectToSendButton } from "./ConnectToSendButton";
import { solus } from "../../runtime";
import * as Dialog from "../../components/ui/Dialog";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { replaceTextSelection } from "@solus-mobile/lib/client/textPaste";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@solus-mobile/lib/client/contracts/chatAttachment";
import { isUsageLimitsCommand } from "@solus-mobile/lib/shared/usageLimits";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { memo, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { Keyboard, Platform, View } from "react-native";
import { composerImageGallery } from "../../lib/composerImageGallery";
import { filePreviewGallery } from "../../lib/filePreviewGallery";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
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
  COMPOSER_TRANSITION_DURATION_MS,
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
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>, onPreviewReady: () => void) => Promise<boolean>;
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

function AnimatedComposerSection(props: {
  readonly open: boolean;
  readonly initialHeight: number;
  readonly children: ReactNode;
}) {
  const [rendered, setRendered] = useState<ReactNode>(props.open ? props.children : null);
  const [mounted, setMounted] = useState(props.open);
  const measuredHeight = useSharedValue(props.open ? props.initialHeight : 0);
  const progress = useSharedValue(props.open ? 1 : 0);

  if (props.open && props.children !== rendered) {
    setRendered(props.children);
  }
  if (props.open && !mounted) {
    setMounted(true);
  }

  useEffect(() => {
    const timing = {
      duration: 190,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    };
    if (props.open) {
      progress.value = withTiming(1, timing);
      return;
    }
    progress.value = withTiming(0, { ...timing, duration: 170 });
    const timer = setTimeout(() => {
      setMounted(false);
      setRendered(null);
    }, 185);
    return () => clearTimeout(timer);
  }, [props.open, progress]);

  const containerStyle = useAnimatedStyle(() => ({
    height: measuredHeight.value * progress.value,
    opacity: progress.value,
    overflow: "hidden",
  }));

  if (!mounted && !props.open) return null;

  return (
    <Animated.View
      pointerEvents={props.open ? "auto" : "none"}
      style={containerStyle}
    >
      <View
        style={{ position: "absolute", left: 0, right: 0, top: 0 }}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.height;
          if (next > 0) measuredHeight.value = next;
        }}
      >
        {props.open ? props.children : rendered}
      </View>
    </Animated.View>
  );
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
  const projectRoot = useConversationMeta(store, selectProjectRoot);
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

  const voiceInput = useVoiceInputController({
    ownerKey: composerDraftKey,
    label: title || gt("Untitled thread"),
    readDraftMessage: () => getComposerDraftSnapshot(composerDraftKey).text,
    selection: () => readComposerDraftCaret(composerDraftKey),
    hidden: props.hidden,
    onChangeDraftMessage: (text) => setComposerDraftText(composerDraftKey, text),
    onChangeSelection: (selection) =>
      rememberComposerDraftSelection(composerDraftKey, getComposerDraftSnapshot(composerDraftKey).text, selection),
  });
  const isSubmissionLocked =
    props.interactionLocked === true || queuedEdit?.saving === true || voiceInput.blocksSubmission;
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    messages,
  );
  const isVoiceInputPresented = voicePresentation.statusKind === "active";
  const isExpanded = isFocused || settingsSheetPresentation.keepsComposerExpanded;
  const { usesLargeControls, paddingVertical: surfacePaddingVertical } = useComposerChrome();
  const compactEditor = useCompactComposerEditor(
    bodyText,
    startsDraftText,
    Platform.OS === "ios" && (isFocused || animatedOwnerKey === composerOwnerKey),
  );
  const showsCompactDictation = isVoiceInputPresented;
  const isToolbarVisible = isVoiceInputPresented;
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
  const contextImporting = useComposerContextImporting(composerDraftKey);
  const sendBlockedReason =
    (queuedEdit?.saving === true ? gt("Saving…") : null) ?? props.sendBlockedReason ?? null;
  const canSend =
    (props.canOperateThread || props.connectionState !== "connected") &&
    hasContent &&
    !contextImporting &&
    !isSubmissionLocked &&
    sendBlockedReason === null;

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
  const handleSend = async (followUp?: ActiveTurnComposerAction, advance = false) => {
    if (imageEdit.editorProps) return;
    if (isSubmissionLocked || sendBlockedReason !== null) return;
    if (advance && nativeImageSubmit.hasPendingImages()) return;
    if (nativeImageSubmit.deferSend(followUp)) return;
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
    if (Platform.OS === "ios") await inputRef.current?.flushPendingInput();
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

  const nativeImageSubmit = useSubmitAfterNativeImages({
    draftKey: composerDraftKey,
    readResetGeneration,
    blocked: isSubmissionLocked || sendBlockedReason !== null,
    onPasteImages: props.onNativePasteImages,
    onSubmit: (followUp) => void handleSend(followUp),
  });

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
        <View className="px-[14px] pb-2.5 pt-2">
          <ComposerQueuedEditAttachments
            attachments={keptAttachments}
            disabled={isSubmissionLocked}
            onRemove={queuedEdit.onRemoveExistingAttachment}
          />
        </View>
      ) : null}
      {stripAttachments.length > 0 || pendingNativeImageCount > 0 ? (
        <View className="px-[14px] pb-2.5 pt-2">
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

  const modelControl = (
    <View className={compactEditor.isExpanded ? "min-w-0 shrink" : "shrink-0"}>
      <ComposerModelControl
        size={usesLargeControls ? "large" : "regular"}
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
        size={usesLargeControls ? "large" : "regular"}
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
          hostId={hostId}
          sessionId={props.isDraft ? null : sessionId}
          projectCwd={projectCwd}
          projectRoot={projectRoot}
          hasSession={!props.isDraft}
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
          <AnimatedComposerSection open={hasEditingAttachments} initialHeight={90}>
            {editingAttachments}
          </AnimatedComposerSection>
          <View
            onLayout={(event) => {
              compactEditor.onRowLayout(event);
            }}
          >
            <ComposerDictationDraftContent
              className="flex-row items-end"
              compact
              hidden={showsCompactDictation}
            >
              <ComposerAttachmentButton
                size={usesLargeControls ? "large" : "regular"}
                disabled={isSubmissionLocked}
                supportsFiles
                onPickMedia={() => nativeImageSubmit.pickMedia(props.onPickDraftMedia)}
                onPickFiles={props.onPickDraftFiles}
              />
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
              <Animated.View
                style={[
                  compactEditor.editorStyle,
                  Platform.OS === "android" && showsCompactDictation ? { display: "none" } : undefined,
                ]}
              >
                <DraftComposerEditor
                  hidden={props.hidden}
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
                  readOnly={isSubmissionLocked}
                  onChangeText={(text) => {
                    if (!isSubmissionLocked) props.onChangeDraftMessage(text);
                  }}
                  onPasteImages={(uris, reservedCount = 0) => {
                    if (isSubmissionLocked) {
                      nativeImageSubmit.adjustImageReservations(-reservedCount);
                      return;
                    }
                    void nativeImageSubmit.pasteImages(uris, reservedCount);
                  }}
                  onPasteImagesPending={nativeImageSubmit.adjustImageReservations}
                  onPasteText={(paste) => {
                    if (isSubmissionLocked) return;
                    const wouldExceedInputLimit =
                      paste.value.length -
                        Math.max(0, paste.selection.end - paste.selection.start) +
                        paste.text.length >
                      PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
                    if (wouldExceedInputLimit) {
                      Dialog.alert(
                        gt("Pasted text is too large for this message"),
                        gt("Remove some text or an attachment, then paste again."),
                      );
                      return;
                    }
                    const insertion = replaceTextSelection({
                      value: paste.value,
                      selection: paste.selection,
                      text: paste.text,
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
                style={
                  compactEditor.isExpanded ? { flex: 1, justifyContent: "flex-end" } : undefined
                }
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
                  size={usesLargeControls ? "large" : "regular"}
                  state={voiceInput.state}
                  isAvailable={voiceInput.isAvailable}
                  disabled={isSubmissionLocked}
                  onStart={voiceInput.start}
                  onCancel={voiceInput.cancel}
                />
                {showStopAction ? (
                  <ComposerActionButton
                    size={usesLargeControls ? "large" : "regular"}
                    accessibilityLabel={gt("Stop agent")}
                    icon="stop.fill"
                    variant="danger"
                    disabled={!props.canOperateThread}
                    onPress={props.onStopThread}
                  />
                ) : showResumeAction ? (
                  <ComposerActionButton
                    size={usesLargeControls ? "large" : "regular"}
                    accessibilityLabel={gt("Resume thread")}
                    icon="play"
                    disabled={!props.canOperateThread || resumingQueue}
                    onPress={() => void handleResumeQueue()}
                  />
                ) : props.connectToSend ? (
                  <ConnectToSendButton {...props.connectToSend} />
                ) : (
                  <SendActionButton
                    size={usesLargeControls ? "large" : "regular"}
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
            accessibilityElementsHidden={!isToolbarVisible}
            collapsable={false}
            importantForAccessibility={isToolbarVisible ? "auto" : "no-hide-descendants"}
            pointerEvents={isToolbarVisible ? "auto" : "none"}
            style={{ position: "absolute", bottom: surfacePaddingVertical, left: 0, right: 0 }}
          >
            <ComposerDictationToolbar
              showsDictation={isVoiceInputPresented}
              onShown={focusFinish}
              onHidden={focusStart}
              visible={isToolbarVisible}
            >
              <ComposerToolbarRow
                paddingBottom={0}
                paddingHorizontal={0}
                paddingTop={0}
                style={{ gap: 0 }}
              >
                <ComposerDictationCancelAction
                  size={usesLargeControls ? "large" : "regular"}
                  presentation={voicePresentation}
                  onCancel={voiceInput.cancel}
                />
                <ComposerDictationStatus
                  audioLevels={voiceInput.audioLevels}
                  elapsedSeconds={voiceInput.elapsedSeconds}
                  phase={voiceInput.state.phase}
                  presentation={voicePresentation}
                />
                <View className="shrink-0 flex-row items-center">
                  <ComposerDictationPrimaryAction
                    ref={dictationFinishRef}
                    size={usesLargeControls ? "large" : "regular"}
                    state={voiceInput.state}
                    presentation={voicePresentation}
                    isAvailable={voiceInput.isAvailable}
                    disabled={isSubmissionLocked}
                    onStart={voiceInput.start}
                    onConfirm={voiceInput.stop}
                    onCancel={voiceInput.cancel}
                  />
                  {showStopAction ? (
                    <ComposerActionButton
                      size={usesLargeControls ? "large" : "regular"}
                      accessibilityLabel={gt("Stop agent")}
                      icon="stop.fill"
                      variant="danger"
                      disabled={!props.canOperateThread}
                      onPress={props.onStopThread}
                    />
                  ) : showResumeAction && voicePresentation.showsSend ? (
                    <ComposerActionButton
                      size={usesLargeControls ? "large" : "regular"}
                      accessibilityLabel={gt("Resume thread")}
                      icon="play"
                      disabled={!props.canOperateThread || resumingQueue}
                      onPress={() => void handleResumeQueue()}
                    />
                  ) : voicePresentation.showsSend && props.connectToSend ? (
                    <ConnectToSendButton {...props.connectToSend} />
                  ) : voicePresentation.showsSend ? (
                    <SendActionButton
                      size={usesLargeControls ? "large" : "regular"}
                      accessibilityLabel={sendBlockedReason ?? sendLabel}
                      presentation={sendPresentation}
                      disabled={!canSend}
                      onSendAndNext={sendAndNext}
                      onSend={handleSend}
                    />
                  ) : null}
                </View>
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
