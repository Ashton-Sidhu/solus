import { isSessionWorktreeSetup, worktreeSetupCardId } from "@solus/contracts/setup-card";
import { sessionWorktreeSetup } from "./session-worktree-setup";
import { useRequestTurnStop } from "./use-request-turn-stop";
import { parseSideChatCommand } from "@t3tools/shared/composerTrigger";
import { isModelPickerAgentVisible } from "@solus/client-core/model-picker-agents";
import { projectThreadContentPresentation, threadSyncStatusLabel, type ThreadContentPresentation } from "../features/threads/threadContentPresentation";
import { useAwayHostCard } from "./use-away-host-card";
import { useDelayedStatus } from "../lib/useDelayedStatus";
import { keptQueuedEditAttachments } from "../state/queued-run-edit";
import { beginHostQueuedRunEdit, hostQueueMessage, saveHostQueuedRunEdit } from "./queue-messages";
import {
  hostApprovalCard,
  hostApprovalResponder,
  sendHostApprovalFeedback,
  useHostApprovalResponses,
} from "./approval-requests";
import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import { confirmComposerDispatch, submitThreadComposerMessage } from "../state/submit-thread-composer-message";
import { enqueueHostThreadMessage } from "./enqueue-thread-message";
import { incomingShareImports } from "../features/sharing/IncomingShareProvider";
import type { QueuedThreadMessage } from "../state/thread-outbox-model";
import { hostComposerDelivery } from "./composer-delivery";
import { backgroundTasks } from "./session-work";
import { submitNewTaskDraft } from "../features/threads/finish-draft-submission";
import type { ThreadDetailScreenProps } from "../features/threads/ThreadDetailScreen";
import { useAtomValue } from "@effect/atom-react";
import { msg, useMessages } from "gt-react-native";
import { m } from "../i18n/messages";
import { AsyncResult } from "effect/reactivity";
import { mobilePreferencesAtom } from "../state/preferences";
import type { ComposerEditorHandle } from "../components/ComposerEditor";
import { useThreadComposerInput } from "../state/use-thread-composer-input";
import type { QueueAttachment } from "@solus/contracts/session-queue";
import { isChat } from "@solus/contracts/chat";
import { projectIconSourceOf } from "@solus/client-core/project-icon";
import { questionTakesAttachments } from "@solus/contracts/question-answer";
import { useRememberThreadProject } from "../features/threads/useRememberThreadProject";
import { MAX_ATTACHMENT_UPLOAD_BYTES } from "@solus/contracts/rpc";
import { imageMimeType } from "@t3tools/shared/image";
import { MAX_VIDEO_UPLOAD_BYTES, videoMimeType } from "@solus/contracts/media-types";
import {
  convertPastedImagesToAttachments,
  convertPastedMediaToAttachments,
  createComposerFileAttachment,
  pickComposerMedia,
  type DraftComposerAttachment,
} from "../lib/composerImages";
import { takeComposerMedia } from "./composer-media";
import { hasComposerDraftOperations, startComposerDraftOperation } from "../state/composerDraftOperations";
import { composerUploadMedia, messageAttachments } from "./upload-images";
import {
  pendingInputAnswers,
  pendingInputQuestions,
  toggleQuestionOption,
  typeQuestionRemark,
} from "./pending-question";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { connectionTone } from "../features/connection/connectionTone";
import { hasOwnCard } from "@solus-mobile/features/conversation/lib/pending-requests";
import { pickComposerFiles } from "@solus-mobile/features/threads/composer-attachment-pickers";
import { modelInstanceId, runOptionSelections } from "./model-picker-catalog";
import { modelLabel } from "@solus-mobile/features/conversation/lib/run-settings";
import { RequestCards, RequestPanels } from "./RequestCards";
import {
  resolveConversationImage,
} from "./ConversationMedia";
import { sessionFeed, sessionFeedSummary } from "./session-feed";
import type { ThreadFeedEntry } from "../lib/threadActivity";

import { useReplyDestination } from "../features/threads/use-reply-destination";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import { File } from "expo-file-system";
import { KeyboardController } from "react-native-keyboard-controller";
import { useNavigation } from "@react-navigation/native";
import { CommandId, EnvironmentId, MessageId, PROVIDER_SEND_TURN_MAX_ATTACHMENTS, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { AGENT_LABELS, isSessionBusyStatus, isSteerableStatus, requestExpiryText, type SessionStatus } from "@solus/contracts/types";
import { queueAfterTurnPlaceholder } from "@solus-mobile/features/conversation/lib/turn-author";
import { seatProviderSchema } from "@solus/contracts/seats";
import { connectionNeededIn, sendsOrConnects } from "@solus/client-core/agent-connection";
import { useHostMachine } from "./use-host-machine";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import {
  clearComposerDraft,
  createNewTaskDraft,
  getComposerDraftSnapshot,
  composerContextImportsAtom,
  questionAttachmentDraftsAtom,
  sameComposerDraftState,
  removeComposerDraftAttachment,
  setComposerDraftText,
  setComposerDraftContext,
} from "../state/use-composer-drafts";
import { hostQueryScope, useHostQueryScope } from "../state/host-query-scope";
import { appAtomRegistry } from "../state/atom-registry";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
  questionAttachmentPreparationAtom,
} from "../state/question-attachments";
import { useListened } from "@solus-mobile/app/app-context";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { solus, useAutomationName, useSolusWorkspace } from "./runtime";
import { toProviderGoal, toThreadShell } from "./session";
const wip = () => Alert.alert("WIP");
const EMPTY_THREAD_FEED: ReadonlyArray<ThreadFeedEntry> = [];
const EMPTY_QUEUED_MESSAGES: ReadonlyArray<QueuedThreadMessage> = [];
export function useThreadScreenData({
  draftKey,
  isDraft,
  store,
  hostId,
  id,
}: {
  store: ConversationStore;
  draftKey?: string;
  isDraft: boolean;
  hostId: string;
  id: string;
}, shareFlowKey?: string) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const showToolCalls = useSyncExternalStore(
    solus.personal.changes.subscribe,
    () => solus.personal.current().showToolCalls,
  );
  const controller = store.controller;
  const meta = useSyncExternalStore(store.meta.subscribe, store.metaSnapshotOf);
  const environmentId = EnvironmentId.make(hostId);
  const threadId = ThreadId.make(id);
  const followUpBehavior = AsyncResult.isSuccess(preferences)
    ? preferences.value.followUpBehavior ?? "queue"
    : "queue";
  const queuedMessages = useMemo(() => {
    if (!meta.queue.entries.length && !meta.optimisticQueued.length && !meta.pendingText) {
      return EMPTY_QUEUED_MESSAGES;
    }
    const resolvePath = (path: string, refresh?: boolean) =>
      resolveConversationImage(store, path, refresh).then((image) => image.uri);
    const hostMessages = meta.queue.entries
      .map((entry) => hostQueueMessage(environmentId, threadId, entry, resolvePath));
    const seen = new Set(hostMessages.map((message) => String(message.messageId)));
    const optimistic = meta.optimisticQueued
      .filter((item) => !seen.has(item.id))
      .map((item) => ({
        environmentId,
        threadId,
        messageId: MessageId.make(item.id),
        commandId: CommandId.make(item.id),
        createdAt: item.timestamp ? new Date(item.timestamp).toISOString() : new Date().toISOString(),
        text: item.text,
        attachments: [],
        hostQueue: {
          queueId: item.id,
          revision: 0,
          attachments: messageAttachments(id, item.id, item.attachments, resolvePath),
        },
      }));
    const combined = optimistic.length ? [...hostMessages, ...optimistic] : hostMessages;
    const pending = meta.pendingText;
    if (!pending || combined.some((message) => message.messageId === pending.messageId)) return combined;
    return [...combined, {
      environmentId, threadId,
      messageId: MessageId.make(pending.messageId),
      commandId: CommandId.make(pending.commandId),
      createdAt: pending.createdAt,
      text: pending.text,
      attachments: [],
    }];
  }, [meta.pendingText, meta.queue.entries, meta.optimisticQueued, environmentId, threadId, id, store]);
  const directory = useSolusWorkspace();
  const navigation = useNavigation();
  const replyDestination = useReplyDestination();
  const [openedAt] = useState(Date.now);
  const listed = useSyncExternalStore(
    solus.threads.changes.subscribe,
    () => solus.threads.thread(hostId, id)?.record,
  );
  const automationName = useAutomationName(hostId, listed?.startedBy);
  const listKey = threadKey(hostId, id);
  const view = useListened(solus.threadList.changes, () =>
    solus.threadList.facts().views.get(listKey) ?? listed?.view,
  );
  const state = useListened(solus.threadList.changes, () =>
    solus.threadList.facts().states.get(listKey) ?? listed?.state,
  );
  const busy = isSessionBusyStatus(meta.status);
  const machine = useHostMachine(hostId);
  const seatProvider = seatProviderSchema.safeParse(meta.run.provider);
  const connectToSend = seatProvider.success && controller.mayDrive &&
    sendsOrConnects({ needsConnection: connectionNeededIn(machine, meta.run.provider, meta.run.workingDirectory), isBusy: busy }) === "connect"
    ? {
        provider: seatProvider.data,
        label: seatProvider.data === "codex" ? "Sign in with ChatGPT" : `Connect ${AGENT_LABELS[seatProvider.data]} to send`,
        onPress: () => void controller.auth.run({ kind: "login", provider: seatProvider.data }, meta.run.workingDirectory),
      }
    : null;
  const feedAtom = sessionFeed(store);
  const feedSummary = useAtomValue(sessionFeedSummary(store));
  const shell = useMemo(() => toThreadShell(
    hostId,
    {
      ...(listed ?? {
        sessionId: id,
        provider: meta.run.provider,
        projectPath: meta.run.workingDirectory,
        title: meta.run.title,
        customTitle: null,
        createdAt: openedAt,
        lastActivityAt: openedAt,
        model: meta.run.model,
        cwd: null,
        isWorktree: false,
        branch: null,
        status: "idle",
      }),
      provider: meta.run.provider,
      model: meta.run.model,
      status: busy ? "running" : listed?.status === "interrupted" ? "interrupted" : "idle",
    },
    meta.run.permissionMode,
    view,
    state,
  ), [
    hostId,
    listed,
    id,
    meta.run.provider,
    meta.run.workingDirectory,
    meta.run.title,
    meta.run.model,
    meta.run.permissionMode,
    openedAt,
    busy,
    view,
    state,
  ]);
  const env = directory.environments.find((entry) => entry.environmentId === hostId);
  const firstPromptEditor = useRef<ComposerEditorHandle>(null);
  const showingDraft = isDraft && !meta.pendingText && !feedSummary.hasUserMessage;
  const detailRef = useMemo(() => ({ environmentId, threadId }), [environmentId, threadId]);
  const key = scopedThreadKey(environmentId, threadId);
  const inputKey = showingDraft ? draftKey ?? `draft:${key}` : key;
  const chooseDraftContext = (environment: boolean) => {
    firstPromptEditor.current?.blur();
    void KeyboardController.dismiss({ animated: true });
    const source =
      meta.attachments.length || meta.uploading ? { hostId, sessionId: id } : undefined;
    const saved =
      draftKey ??
      createNewTaskDraft({
        environmentId: shell.environmentId,
        projectId: shell.projectId,
        solusProjectId: meta.run.isProjectPicked ? meta.run.projectId : undefined,
      });
    if (!draftKey) {
      const draft = getComposerDraftSnapshot(inputKey);
      setComposerDraftText(saved, draft.text);
      setComposerDraftContext(saved, draft.context);
    }
    if (environment)
      navigation.navigate("NewTaskEnvironment", {
        draftId: saved,
        environmentId: hostId,
        source,
        solusProjectId: meta.run.projectId ?? null,
      });
    else navigation.navigate("NewTaskProject", {
      draftId: saved,
      source,
      currentProject: { hostId, path: meta.run.projectDirectory, solusProjectId: meta.run.projectId },
    });
  };
  const project = directory.projects.find(
    (p) => p.environmentId === hostId && p.id === shell.projectId,
  );
  useRememberThreadProject(project ?? null);
  const activeProject = useListened(solus.projects.changes, () => {
    if (meta.run.projectId) return solus.projects.projectOf(meta.run.projectId);
    if (!project && !meta.run.isProjectPicked)
      return solus.projects.containerProjectAt(hostId, shell.projectId);
    return undefined;
  });
  const placeName = activeProject?.name ?? project?.title;
  const draftTitle =
    placeName ?? (isChat(meta.run.workingDirectory) ? "No project" : meta.run.workingDirectory);
  const {
    queuedRunEdit: edit, composerDraftKey: composerKey, currentDraftKey, beginQueuedEditSave,
    cancelQueuedRunEdit, onChangeDraftMessage, onRemoveQueuedEditAttachment, isSavingQueuedEdit,
  } = useThreadComposerInput(key, inputKey);
  const editedModel = edit?.hostModelSelection ?? edit?.hostInitialModel;
  const [editUploads, setEditUploads] = useState<(QueueAttachment & { previewUri: string; draftAttachmentId?: string })[]>([]);
  const [pickingEdit, setPickingEdit] = useState(false);
  const attachingPreview = useRef<string | null>(null);
  const editRunId = edit?.runId;
  useEffect(() => {
    setEditUploads([]);
    setPickingEdit(false);
  }, [editRunId]);
  const activeComposer = useRef<string | null>(composerKey);
  useLayoutEffect(() => {
    activeComposer.current = composerKey;
    return () => { activeComposer.current = null; };
  }, [composerKey]);
  const pickFiles = async (
    pick: (isCurrent: () => boolean, signal: AbortSignal) => Promise<{
      files: Awaited<ReturnType<typeof pickComposerFiles>>;
      error?: string | null;
    }>,
    errorTitle: string,
    onPreviewReady?: () => void,
  ) => {
    if (!controller.mayDrive) return false;
    if (edit && (pickingEdit || isSavingQueuedEdit || hasComposerDraftOperations(composerKey))) return false;
    if (edit) setPickingEdit(true);
    const operation = startComposerDraftOperation(composerKey);
    const isCurrent = () => !operation.signal.aborted &&
      connectionScope === hostQueryScope(hostId) && composerKey === currentDraftKey() &&
      activeComposer.current === composerKey && controller.mayDrive;
    function reportFailure() {
      if (isCurrent()) {
        Alert.alert(errorTitle, "Check the file and the host connection, then try again.");
      }
    }
    let ok = false;
    try {
      const { files, error } = await pick(isCurrent, operation.signal);
      if (isCurrent()) {
        if (error) Alert.alert(errorTitle, error);
        if (files.length) {
          if (edit) {
            const uploads = await controller.uploadPickedFiles(files);
            if (isCurrent()) {
              setEditUploads((old) => [
                ...old,
                ...uploads.map((file, i) => ({ ...file, previewUri: files[i]!.uri, draftAttachmentId: files[i]!.draftAttachmentId })),
              ]);
              if (onPreviewReady) onPreviewReady();
              ok = !error;
            }
          } else {
            void controller.attach(files).catch(reportFailure);
            if (onPreviewReady) onPreviewReady();
            ok = !error;
          }
        }
      }
    } catch {
      reportFailure();
    }
    if (edit && activeComposer.current === composerKey) setPickingEdit(false);
    operation.finish();
    return ok;
  };
  const existingMediaCount = () => {
    const current = store.metaSnapshotOf();
    const draft = getComposerDraftSnapshot(composerKey);
    return (edit
      ? keptQueuedEditAttachments(edit, draft.context).length + editUploads.length
      : current.attachments.length + current.uploading + current.failedAttachments.length) +
      draft.attachments.length;
  };
  const openQuestion = meta.questions.find(q => !q.expired && !hasOwnCard(q));
  const waitingQuestion = openQuestion && controller.requestWaitsOn(openQuestion) ? openQuestion : undefined;
  const question = waitingQuestion ? undefined : openQuestion;
  const isAsyncQuestion = question?.responseMode === "message";
  const takesAttachments = question ? questionTakesAttachments(question) : false;
  const pending = question
    ? {
        requestId: RuntimeRequestId.make(question.questionId),
        createdAt: shell.updatedAt,
        responseCapability: "live" as const,
        dismissible: isAsyncQuestion,
        questions: pendingInputQuestions(question),
      }
    : null;
  const connectionScope = useHostQueryScope(hostId);
  const accountScope = solus.sessionCache.scope();
  const facts = solus.connections.connection(hostId)?.facts;
  useEffect(() => { facts?.ensure("capabilities"); }, [facts]);
  const hostCapabilities = useSyncExternalStore(
    useCallback((notify) => facts?.subscribe(notify) ?? (() => {}), [facts]),
    () => facts?.value("capabilities"),
  );
  const canUploadQuestionAttachments = controller.mayDrive && hostCapabilities?.attachUpload === true;
  const offersSideChat = !showingDraft && controller.mayDrive && hostCapabilities?.sessionComposer?.sideChatCommands === true;
  const attachmentDrafts = useAtomValue(
    questionAttachmentDraftsAtom(takesAttachments
      ? questionAttachmentDraftPrefix(environmentId, threadId, accountScope)
      : ""),
  );
  const preparations = useAtomValue(questionAttachmentPreparationAtom);
  const attachmentKeys = takesAttachments && pending
    ? pending.questions.map(({ id }) => questionAttachmentDraftKey(
      environmentId, threadId, pending.requestId, id, accountScope,
    ))
    : [];
  const draftOwner = JSON.stringify([accountScope, hostId, threadId, pending?.requestId]);
  const [draftState, setDraftState] = useState<{
    id: string;
    drafts: Record<string, PendingUserInputDraftAnswer>;
  }>({ id: "", drafts: {} });
  const drafts = draftState.id === draftOwner ? draftState.drafts : {};
  const [respondingQuestion, setRespondingQuestion] = useState<string | null>(null);
  const questionResponses = useRef(new Set<string>());
  const { respondToPermission, respondingPermissionId } = useHostApprovalResponses(store);
  const answerDrafts = takesAttachments && pending
    ? Object.fromEntries(pending.questions.map(({ id }, index) => {
      const key = attachmentKeys[index]!;
      const attachmentCount = attachmentDrafts[key]?.attachments.length ?? 0;
      return [id, {
        ...drafts[id],
        attachmentCount,
        attachmentsBlocked: (preparations[key] ?? 0) > 0 ||
          (attachmentCount > 0 && !canUploadQuestionAttachments),
      }];
    }))
    : drafts;
  const answers = pending ? buildPendingUserInputAnswers(pending.questions, answerDrafts) : null;
  const respondToQuestion = async (dismiss: boolean) => {
    if (!pending || !controller.mayApprove || questionResponses.current.has(draftOwner) ||
        (dismiss ? !pending.dismissible : !answers)) return;
    if (connectionScope !== hostQueryScope(hostId)) return;
    if (!dismiss && attachmentKeys.some((key) =>
      (appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0)) return;
    questionResponses.current.add(draftOwner);
    setRespondingQuestion(draftOwner);
    const submitAnswer = async () => {
      const attachmentPaths: Record<string, string[]> = {};
      if (!dismiss) {
        for (const [index, key] of attachmentKeys.entries()) {
          const attachments = getComposerDraftSnapshot(key).attachments;
          if (attachments.length === 0) continue;
          const uploaded = await controller.uploadPickedFiles(attachments.map((attachment) => {
            if (!attachment.fileUri) throw new Error("The attached file is no longer on this device.");
            return { uri: attachment.fileUri, name: attachment.name, mimeType: attachment.mimeType, size: attachment.sizeBytes };
          }));
          attachmentPaths[pending.questions[index]!.id] = uploaded.map((file) => file.hostPath);
        }
      }
      if (connectionScope === hostQueryScope(hostId) &&
          controller.model.questions.some((question) => question.questionId === pending.requestId && !question.expired)) {
        const sent = await controller.answerQuestion(
          pending.requestId,
          dismiss ? {} : pendingInputAnswers(pending.questions, drafts, attachmentPaths),
        );
        if (sent) {
          for (const key of attachmentKeys) clearComposerDraft(key);
        }
      }
    };
    await submitAnswer().catch((error: unknown) => {
      if (connectionScope === hostQueryScope(hostId))
        Alert.alert("Could not send the answer", error instanceof Error ? error.message : "Try again.");
    });
    questionResponses.current.delete(draftOwner);
    setRespondingQuestion((current) => current === draftOwner ? null : current);
  };
  const displayedPermission = meta.permissions.find((item) => !item.expired) ?? meta.permissions[0];
  const permissionWaitsOn = displayedPermission ? controller.requestWaitsOn(displayedPermission) : null;
  const projectedApproval = displayedPermission && !permissionWaitsOn ? hostApprovalCard(displayedPermission) : null;
  const approval = projectedApproval ? { ...projectedApproval.approval, createdAt: shell.updatedAt } : null;
  const respondToApproval = hostApprovalResponder(
    projectedApproval?.optionIds ?? new Map(),
    respondToPermission,
  );
  const othersRunningTurn = (status: SessionStatus) =>
    isSessionBusyStatus(status) ? controller.othersTurnAuthor : null;
  const fillOpeningHistory = meta.canFillOpeningHistory ? controller.fillOpeningHistory : undefined;
  const historyControls = useMemo(() => {
    const history = meta.history;
    const window = controller.model.historyWindow;
    const ordinal = meta.historyGapOrdinal;
    const gaps = ordinal === null ? [] : [{ ordinal, seamItemId: "recent-history" }];
    const hasMoreHistory = window ? !!window.older : history.hasMoreHistory;
    if (!hasMoreHistory && history.error === null && gaps.length === 0 && !window) return undefined;
    return {
      ...history,
      hasMoreHistory,
      gaps,
      onLoadGap: () => controller.loadHistoryGap("newer"),
      fillOpeningHistory,
      hasOpeningPage: meta.hasOpeningPage,
      onLoadEarlier: () => void controller.loadOlder(),
      onLoadThrough: (throughEntryId: string) => void controller.loadOlder(throughEntryId),
    };
  }, [meta.history, meta.historyGapOrdinal, meta.hasOpeningPage, controller, fillOpeningHistory]);
  const connectionState = env?.connectionState ?? "offline";
  const loadError = meta.phase.kind === "error" ? meta.phase : null;
  const hasDetail = !loadError?.noAccess && (feedSummary.hasRows || meta.phase.kind === "ready");
  const detailError = loadError?.message ?? null;
  const resolve = useMessages();
  const awayHostCard = useAwayHostCard({
    store, meta, hostId,
    hostLabel: env?.environmentLabel ?? hostId,
    hasContent: showingDraft || feedSummary.hasRows || loadError?.noAccess === true,
    onOpenConnectionEditor: () => navigation.navigate("SettingsEnvironments"),
  });
  const contentPresentation: ThreadContentPresentation = useMemo(
    () =>
      awayHostCard
        ? { kind: "away-host", card: awayHostCard }
        : projectThreadContentPresentation({ hasDetail, detailError, detailDeleted: false, connectionState, resolve }),
    [awayHostCard, hasDetail, detailError, connectionState, resolve],
  );
  const editHostQueuedMessage = useCallback((message: QueuedThreadMessage) => {
    const entry = store.metaSnapshotOf().queue.entries.find(
      (item) => (item.clientPromptId ?? item.queueId) === message.messageId,
    );
    if (!entry) return false;
    return beginHostQueuedRunEdit(store, message, entry.queueId, (path, refresh) =>
      resolveConversationImage(store, path, refresh).then((image) => image.uri),
    );
  }, [store]);
  const syncStatus = useDelayedStatus(key, showingDraft || meta.phase.kind === "ready"
    ? null
    : threadSyncStatusLabel(feedSummary.hasRows ? "cached" : "synchronizing", contentPresentation.kind, loadError !== null));
  const setup = store.item("setup:" + worktreeSetupCardId(id));
  const worktreeCard = setup?.kind === "setup" && isSessionWorktreeSetup(setup.card, id)
    ? setup.card : null;
  const mayDrive = controller.mayDrive;
  const worktreeSetup = useMemo(() => {
    if (!worktreeCard) return null;
    return sessionWorktreeSetup(store, threadId, worktreeCard, openedAt, mayDrive);
  }, [store, threadId, worktreeCard, openedAt, mayDrive]);
  const pendingBackgroundTasks = backgroundTasks({
    backgroundTasks: controller.model.backgroundTasks,
    backgroundWorkRunning: meta.backgroundWorkRunning,
    status: meta.status,
  });
  const goal = useMemo(() => toProviderGoal(meta.goal), [meta.goal]);
  const selectedThread = { ...shell, pendingBackgroundTasks, goal };
  const handleAttachPreviewFile = useEffectEvent(
    async (
      loadFile: (
        signal: AbortSignal,
      ) => Promise<{
        readonly uri: string;
        readonly name: string;
        readonly mimeType: string;
        readonly dispose: () => void;
      } | null>,
    ) => {
      await pickFiles(async (isCurrent, signal) => {
        if (!isCurrent()) return { files: [] };
        const file = await loadFile(signal);
        if (!file) return { files: [] };
        try {
          if (!isCurrent()) return { files: [] };
          if (file.mimeType.startsWith("image/") || imageMimeType(file) !== null) {
            const result = await convertPastedImagesToAttachments({
              uris: [file.uri],
              previewNames: [file.name],
              existingCount: existingMediaCount(),
            });
            return { files: await takeComposerMedia(result.attachments, isCurrent), error: result.error };
          }
          const attachment = await createComposerFileAttachment({
            uri: file.uri,
            name: file.name,
            mimeType: file.mimeType || "application/octet-stream",
            sizeBytes: null,
            maxBytes: videoMimeType(file) ? MAX_VIDEO_UPLOAD_BYTES : MAX_ATTACHMENT_UPLOAD_BYTES,
          });
          return { files: await takeComposerMedia([attachment], isCurrent) };
        } finally {
          file.dispose();
        }
      }, m(msg("Could not attach file")));
    },
  );
  const onAttachPreviewFileStable = useCallback(
    (
      loadFile: (
        signal: AbortSignal,
      ) => Promise<{
        readonly uri: string;
        readonly name: string;
        readonly mimeType: string;
        readonly dispose: () => void;
      } | null>,
    ) => handleAttachPreviewFile(loadFile),
    [],
  );
  const requestStop = useRequestTurnStop(controller, hostCapabilities?.stopSessionTurn === true);
  const binding = {
    worktreeSetup,
    selectedThread,
    onStopBackgroundWork: () => void controller.stopBackgroundWork(),
    composerModelSelection: editedModel
      ? {
          instanceId: modelInstanceId(editedModel.provider),
          model: editedModel.modelConfig.modelId ?? "",
          options: runOptionSelections(editedModel.modelConfig),
        }
      : undefined,
    modelDisplayName: modelLabel(
      editedModel?.provider ?? meta.run.provider,
      editedModel ? (editedModel.modelConfig.modelId ?? "") : meta.run.model,
      meta.runOptions.agents?.find((agent) => agent.id === (editedModel?.provider ?? meta.run.provider)),
    ),
    environmentId,
    projectWorkspaceRoot: meta.run.workingDirectory,
    threadCwd: meta.run.workingDirectory,
    selectedThreadDetailRef: showingDraft ? null : detailRef,
    selectedThreadFeed: EMPTY_THREAD_FEED,
    selectedThreadFeedAtom: feedAtom,
    hasUserMessage: feedSummary.hasUserMessage,
    hasCompactableUserMessage: feedSummary.hasCompactableUserMessage,
    screenTone: connectionTone(env?.connectionState ?? "offline"),
    connectionError: meta.phase.kind === "error" ? meta.phase.message : null,
    contentPresentation,
    historyControls,
    resolveHistoryJump: (messageId) => MessageId.make(controller.resolveHistoryJump(messageId)),
    environmentLabel: env?.environmentLabel ?? null,
    connectionStateLabel: env?.connectionState ?? "offline",
    canOperateThread: controller.mayDrive,
    activeThreadBusy: busy,
    canStopThread: !showingDraft && meta.canStopTurn && controller.mayDrive,
    onStopThread: requestStop,
    onReconnectEnvironment: () => solus.connections.retry(hostId),
    onOpenConnectionEditor: () => navigation.navigate("SettingsEnvironments"),
    requestPanels:
      Boolean(displayedPermission && !approval) ||
      waitingQuestion ||
      meta.pendingPlan ||
      meta.agentPlans.length > 0 ? (
        <RequestPanels
          store={store}
          meta={meta}
          showPermission={approval === null}
          waitingQuestion={waitingQuestion}
          respondToPermission={respondToPermission}
          respondingPermissionId={respondingPermissionId}
        />
      ) : null,
    composerCards: <RequestCards store={store} meta={meta} draft={showingDraft} />,
    privateInputActive: meta.questions.some(q => !q.expired && q.kind === "secret" && !controller.requestWaitsOn(q)),
    mayAnswerRequests: controller.mayApprove,
    activePendingApproval: approval,
    activePendingApprovals: approval ? [approval] : [],
    approvalFeedbackOnly: true,
    approvalExpiryReason: displayedPermission?.expired
      ? requestExpiryText(displayedPermission.expired)
      : undefined,
    respondingApprovalId: respondingPermissionId ? RuntimeRequestId.make(respondingPermissionId) : null,
    onRespondToApproval: respondToApproval,
    composerDraftKey: composerKey,
    onChangeDraftMessage,
    onSendCommand: async (text) => {
      if (!controller.mayDrive) return null;
      const submission = controller.submit(text);
      await submission.delivered;
      return submission.messageId === null ? null : MessageId.make(submission.messageId);
    },
    onSendMessage: async (action, before, onWillEnqueue, advance) => {
      const isCurrent = () => accountScope === solus.sessionCache.scope();
      if (
        !isCurrent() ||
        composerKey !== currentDraftKey() ||
        appAtomRegistry.get(composerContextImportsAtom)[composerKey] ||
        (shareFlowKey && appAtomRegistry.get(incomingShareImports.inFlightAtom(shareFlowKey)))
      ) return null;
      const draft = getComposerDraftSnapshot(composerKey);
      if (!edit && !before && parseSideChatCommand(draft.text) && !offersSideChat) {
        Alert.alert("Side chat not started", "This host does not support side chats.");
        return null;
      }
      const sameDraft = () =>
        isCurrent() &&
        sameComposerDraftState(draft, getComposerDraftSnapshot(composerKey));
      if (edit) {
        if (hasComposerDraftOperations(composerKey)) {
          Alert.alert(m(msg("Could not save the queued message")), m(msg("Wait for draft changes to finish before saving.")));
          return null;
        }
        if (
          !controller.mayDrive ||
          pickingEdit || attachingPreview.current === composerKey ||
          (!draft.text.trim() && !draft.context?.records.length && !draft.attachments.length &&
           !keptQueuedEditAttachments(edit, draft.context).length && !editUploads.length)
        )
          return null;
        const finish = beginQueuedEditSave();
        if (!finish) return null;
        const scope = hostQueryScope(hostId);
        const pendingUploads = draft.attachments.length
          ? controller.uploadPickedFiles(draft.attachments.map(attachment => ({
            draftAttachmentId: attachment.id,
            uri: attachment.fileUri ?? (attachment.type === "image" ? attachment.previewUri : attachment.fileUri),
            name: attachment.name,
            mimeType: attachment.mimeType,
            size: attachment.sizeBytes,
          })))
          : Promise.resolve([]);
        return pendingUploads.then((draftUploads) => {
          if (scope !== hostQueryScope(hostId) || !sameDraft()) {
            finish(false);
            return null;
          }
          return saveHostQueuedRunEdit(store, edit, draft, [
            ...draftUploads, ...editUploads.map(({ previewUri: _previewUri, draftAttachmentId: _draftAttachmentId, ...file }) => file),
          ]).then(() => {
            const current = scope === hostQueryScope(hostId);
            if (!finish(current) || !current) return null;
            if (sameDraft()) setComposerDraftText(composerKey, "");
            return edit.messageId;
          });
        }).catch((error: unknown) => {
          if (finish(false) && scope === hostQueryScope(hostId))
            Alert.alert("Could not edit queued message", String(error));
          return null;
        });
      }
      if (
        (!draft.text.trim() && !draft.context?.records.length && !draft.attachments.length && !controller.attachments.length && !controller.uploading) ||
        store.metaSnapshotOf().questions.some((question) => !question.expired && !controller.requestWaitsOn(question))
      )
        return null;
      const permission = store.metaSnapshotOf().permissions.find((item) => !item.expired && !controller.requestWaitsOn(item));
      if (before) {
        if (permission && approval?.requestId !== permission.questionId) return null;
        const proceed = await confirmComposerDispatch(
          composerKey, draft, before,
          Boolean(draft.context || draft.attachments.length || controller.attachments.length || controller.uploading),
          sameDraft,
        );
        if (!proceed || permission) return null;
      } else if (permission) {
        if (!controller.mayApprove || draft.context || draft.attachments.length || controller.attachments.length || controller.uploading)
          return null;
        if (await sendHostApprovalFeedback(permission, draft.text, respondToPermission) && sameDraft())
          setComposerDraftText(inputKey, "");
        return null;
      }
      if (!controller.mayDrive || !isCurrent()) return null;
      const metadata = makeQueuedMessageMetadata();
      const message: QueuedThreadMessage = {
        ...metadata,
        environmentId,
        threadId,
        messageId: MessageId.make(metadata.messageId),
        commandId: CommandId.make(metadata.commandId),
        text: draft.text.trim(),
        context: draft.context,
        attachments: draft.attachments,
        dispatchMode: othersRunningTurn(store.metaSnapshotOf().status)
          ? "queue"
          : hostComposerDelivery(store.metaSnapshotOf().status, followUpBehavior, action),
      };
      const report = (error: unknown) => {
        if (isCurrent()) Alert.alert("Send failed", error instanceof Error ? error.message : String(error));
      };
      const enqueue = (message: QueuedThreadMessage) => {
        const files = message.attachments.map((attachment) => ({
          draftAttachmentId: attachment.id,
          uri: attachment.fileUri ?? (attachment.type === "image" ? attachment.previewUri : attachment.fileUri),
          name: attachment.name,
          mimeType: attachment.mimeType,
          size: attachment.sizeBytes,
        }));
        if (files.length) void controller.attach(files).catch(report);
        const open = advance && !showingDraft && !busy && !edit ? replyDestination(shell) : null;
        return enqueueHostThreadMessage(controller, message, report, open ? () => {
          if (isCurrent() && connectionScope === hostQueryScope(hostId) && navigation.isFocused() && activeComposer.current === composerKey) open();
        } : undefined);
      };
      onWillEnqueue?.(message.messageId);
      if (showingDraft) {
        try {
          return await submitNewTaskDraft(navigation, inputKey, draft.text, message, enqueue, isCurrent, {
            deferKeyboardDismiss: true,
            content: draft,
            onSaveError: report,
          });
        } catch (error) {
          report(error);
          return null;
        }
      }
      return submitThreadComposerMessage(inputKey, message, enqueue, {
        content: draft, isCurrent, onSaveError: report,
      });
    },
    selectedThreadQueueCount: meta.queue.entries.length,
    showToolCalls: showToolCalls,
    followUpBehavior,
    canSteerActiveTurn: !othersRunningTurn(meta.status) && (isSteerableStatus(meta.status) ||
      (approval?.supportsFeedback === true && approval.responseCapability === "live")),
    composerPlaceholder: queueAfterTurnPlaceholder(othersRunningTurn(meta.status)),
    onResumeQueue: meta.queue.held && controller.mayDrive
      ? () => controller.changeQueue({ kind: "resume" })
      : null,
    queuedMessages,
    editHostQueuedMessage: controller.mayDrive ? editHostQueuedMessage : null,
    dispatchingMessageId: meta.pendingText ? MessageId.make(meta.pendingText.messageId) : null,
    serverConfig: null,
    activePendingUserInput: pending,
    questionAttachmentAccess: takesAttachments
      ? { accountScope, canUpload: canUploadQuestionAttachments }
      : undefined,
    activePendingUserInputDrafts: drafts,
    activePendingUserInputAnswers: answers,
    respondingUserInputId: respondingQuestion === draftOwner ? pending?.requestId ?? null : null,
    onSelectUserInputOption: (_id, q, value) =>
      setDraftState({
        id: draftOwner,
        drafts: {
          ...drafts,
          [q.id]: toggleQuestionOption(q, drafts[q.id], value),
        },
      }),
    onChangeUserInputCustomAnswer: (_id, key, value) =>
      setDraftState({ id: draftOwner, drafts: { ...drafts, [key]: typeQuestionRemark(drafts[key], value) } }),
    onSubmitUserInput: () => respondToQuestion(false),
    onDismissUserInput: () => respondToQuestion(true),
    hostMedia: edit
      ? editUploads.flatMap((a): DraftComposerAttachment[] =>
          a.type === "image"
            ? [
                {
                  type: "image" as const,
                  id: a.id,
                  name: a.name,
                  sizeBytes: a.size ?? 0,
                  mimeType: a.mimeType || "image/png",
                  previewUri: a.previewUri,
                },
              ]
            : videoMimeType(a)
              ? [
                  {
                    type: "file",
                    id: a.id,
                    name: a.name,
                    sizeBytes: a.size ?? 0,
                    mimeType: videoMimeType(a)!,
                    fileUri: a.previewUri,
                  },
                ]
              : [],
        )
      : composerUploadMedia(id, meta.attachments, meta.pendingImages, meta.pendingVideos, meta.failedAttachments, meta.mediaOrder),
    hostAttachmentCount: edit
      ? editUploads.length + Number(pickingEdit)
      : meta.attachments.length + meta.uploading + meta.failedAttachments.length,
    onPickDraftMedia: (onImagesSelected, onPreviewReady) => pickFiles(async (isCurrent) => {
      const result = await pickComposerMedia({
        existingCount: existingMediaCount(),
        maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
        acceptSelection: isCurrent,
        onImagesSelected,
      });
      return { files: await takeComposerMedia(result.attachments, isCurrent), error: result.error };
    }, "Could not attach photo or video", onPreviewReady),
    onPickDraftFiles: async () => {
      await pickFiles(async () => ({ files: await pickComposerFiles() }), "Could not attach file");
    },
    onNativePasteImages: (uris, onPreviewReady) => pickFiles(async (isCurrent) => {
      const result = await convertPastedMediaToAttachments({
        uris,
        existingCount: existingMediaCount(),
        maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
      });
      return { files: await takeComposerMedia(result.attachments, isCurrent), error: result.error };
    }, "Could not paste media", onPreviewReady),
    onAttachPreviewImage: controller.mayDrive && !isSavingQueuedEdit ? async (sourceEnvironmentId, load) => {
      if (sourceEnvironmentId && sourceEnvironmentId !== environmentId) return;
      if (attachingPreview.current === composerKey || composerKey !== currentDraftKey() ||
        activeComposer.current !== composerKey || connectionScope !== hostQueryScope(hostId)) return;
      attachingPreview.current = composerKey;
      try {
        await pickFiles(async (isCurrent, signal) => {
          const image = await load(signal);
          if (!image) return { files: [] };
          try {
            if (!isCurrent()) return { files: [] };
            const result = await convertPastedImagesToAttachments({
              uris: [image.uri],
              previewNames: [image.name],
            });
            const files = await takeComposerMedia(result.attachments, isCurrent);
            const current = store.metaSnapshotOf();
            const alreadyAttached = edit
              ? editUploads.map((file) => file.draftAttachmentId)
              : [
                  ...current.attachments.map((file) => file.id),
                  ...current.pendingImages.map((file) => file.id),
                  ...current.failedAttachments.map((file) => file.id),
                ];
            const file = files[0];
            if (!file) return { files, error: result.error };
            const duplicate = alreadyAttached.includes(file.draftAttachmentId);
            if (!duplicate && existingMediaCount() < PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
              return { files, error: result.error };
            }
            const cached = new File(file.uri);
            if (cached.exists) cached.delete();
            return { files: [], error: duplicate ? null : `You can attach up to ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS} attachments.` };
          } finally {
            image.dispose();
          }
        }, "Could not add the image to chat");
      } finally {
        if (attachingPreview.current === composerKey) attachingPreview.current = null;
      }
    } : undefined,
    onAttachPreviewFile: controller.mayDrive && hostCapabilities?.attachUpload === true
      ? onAttachPreviewFileStable
      : undefined,
    onNativePasteText: async (paste) =>
      setComposerDraftText(composerKey, getComposerDraftSnapshot(composerKey).text + paste.text),
    onSaveHostDraftImage: controller.mayDrive ? async (original, replacement, editorIsCurrent) => {
      const isCurrent = () => editorIsCurrent() && connectionScope === hostQueryScope(hostId) &&
        composerKey === currentDraftKey() && activeComposer.current === composerKey && controller.mayDrive;
      const [file] = await takeComposerMedia([replacement], isCurrent);
      if (!file) throw new Error("The draft changed. Open the image again to edit it.");
      const saveImage = async () => {
        if (edit) {
          const [uploaded] = await controller.uploadPickedFiles([file]);
          if (!isCurrent() || !uploaded) throw new Error("The draft changed. Open the image again to edit it.");
          setEditUploads((files) => files.map((item) =>
            item.id === original.id ? { ...uploaded, id: item.id, previewUri: file.uri } : item,
          ));
        } else {
          await controller.replaceDraftImage(original.id, file, isCurrent);
        }
      };
      await saveImage().catch((error: unknown) => {
        const cache = new File(file.uri);
        if (cache.exists) cache.delete();
        throw error;
      });
    } : undefined,
    onRetryHostAttachment: (id: string) => { void controller.retryAttachment(id); },
    onRemoveDraftImage: (id) => {
      if (edit) {
        setEditUploads((files) => files.filter((file) => file.id !== id));
        return;
      }
      removeComposerDraftAttachment(composerKey, id);
      controller.removeAttachment(id);
    },
    feedbackSubmissions: [],
    onDismissFeedback: wip,
    activityRun: null,
    providerStartup: busy ? meta.providerStartup : null,
    runlessWorkActive: busy && !meta.pendingText,
    activeWorkStartedAt: busy && !meta.pendingText ? feedSummary.latestUserCreatedAt : null,
    isCompacting: meta.isCompacting,
    creationState: null,
    queuedRunEdit: edit,
    isSavingQueuedEdit,
    onCancelQueuedRunEdit: cancelQueuedRunEdit,
    onRemoveQueuedEditAttachment,
    canSwitchThreadProvider: controller.mayDrive && !!meta.runOptions.agents?.some(agent =>
      agent.available !== false && agent.id !== meta.run.provider && isModelPickerAgentVisible(agent.id, __DEV__) && !controller.policy.providerDenial(agent.id)),
    offersSideChat,
    connectToSend,
  } satisfies Omit<ThreadDetailScreenProps, "header">;
  const headerSubtitle = showingDraft
    ? ""
    : syncStatus ?? [placeName, env?.environmentLabel].filter(Boolean).join(" · ");
  const headerTitle = automationName ?? shell.title;
  const headerDraftKey = showingDraft ? draftKey : undefined;
  const headerProjectRoot = controller.projectRoot;
  const header = useMemo(() => ({
    controller,
    draftKey: headerDraftKey,
    cwd: meta.run.workingDirectory,
    solusProjectId: meta.run.projectId,
    projectRoot: headerProjectRoot,
    projectName: draftTitle,
    title: headerTitle,
    subtitle: headerSubtitle,
    draft: showingDraft,
  }), [
    controller,
    headerDraftKey,
    meta.run.workingDirectory,
    meta.run.projectId,
    headerProjectRoot,
    draftTitle,
    headerTitle,
    headerSubtitle,
    showingDraft,
  ]);
  return {
    binding,
    sessionFolders: meta.sessionFolders,
    draft: showingDraft
      ? {
          editorRef: firstPromptEditor,
          disabled: !controller.mayDrive,
          scratch: isChat(meta.run.workingDirectory),
          title: draftTitle,
          projectBadge: activeProject ? projectIconSourceOf(activeProject) : undefined,
          chooseProject: () => chooseDraftContext(false),
          chooseEnvironment: () => chooseDraftContext(true),
          environmentLabel: env?.environmentLabel ?? hostId,
          connectionState: env?.connectionState ?? ("offline" as const),
        }
      : null,
    header,
  };
}
