<script lang="ts">
  import ComposerCamera from "./ComposerCamera.svelte";
  import { untrack } from "svelte";
  import { useComposerCommands } from "./lib/composer-commands.svelte";
  import {
    CornerDownRight as ArrowBendDownRightIcon,
    ArrowUp as ArrowUpIcon,
    Square as StopIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import {
    getSessionRecords,
    getWorkspaceContext,
    getStatusBarContext,
    getSettingsContext,
    getAgentContext,
    getClientShellContext,
    hosts,
    presenceStore,
    runtime,
    serversStore,
    projectsStore,
  } from "../../contexts";
  import {
    cycledModelId,
    nextPermissionMode,
  } from "../../contexts/workspace/run-config";
  import { agentForProject } from "@solus/contracts/provider-instance-models";
  import { stepReasoningEffort } from "@solus/client-core/reasoning-effort";
  import { workPolicy } from "../../contexts/policy/work-policy.svelte";
  import { track } from "../../lib/analytics";
  import type {
    Attachment,
    PlanReference,
    Prompt,
    PromptDelivery,
    PluginCommandsResult,
    RunConfig,
    WorkReference,
    SessionReference,
  } from "@solus/contracts/types";
  import { isSessionBusyStatus, isSteerableStatus } from "@solus/contracts/types";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import { isEditableTarget } from "../../lib/keybindings/dispatcher.svelte";
  import { effectiveCombo } from "../../lib/keybindings/editing";
  import { formatComboText, isMac } from "../../lib/keybindings/match";
  import { comboHint } from "../../lib/keybindings/manifest";
  import AttachmentChips from "./AttachmentChips.svelte";
  import PastedKeyChips from "./PastedKeyChips.svelte";
  import { pastedKeys } from "./lib/pasted-keys.svelte";
  import VaultSecretChips from "./VaultSecretChips.svelte";
  import { vaultSecrets } from "./lib/vault-secrets.svelte";
  import { settingsHost } from "../settings/lib/settings-host.svelte";
  import ComposerStash from "./ComposerStash.svelte";
  import { useComposerSkills } from "./lib/composer-skills.svelte";
  import { attachmentUploads } from "./lib/attachment-uploads.svelte";
  import { saveDraftImageEdit } from "./lib/draft-image-edit";
  import { currentPromptStashKey, usePromptStash } from "./lib/prompt-stash.store.svelte";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import {
    parseAnnotationAttachmentId,
    removeMarkFromAttachment,
  } from "../browser/lib/annotation-attachment";
  import DeferredPromptEditor from "../ui/DeferredPromptEditor.svelte";
  import RecordingControls from "./RecordingControls.svelte";
  import ConnectToSendButton from "../seats/ConnectToSendButton.svelte";
  import { agentNeedsConnection } from "../../contexts/seats/agent-connection";
  import { sendsOrConnects } from "@solus/client-core/agent-connection";
  import { seatProviderOf } from "../../contexts/seats/seats.store.svelte";
  import { fileDrag } from "../../lib/file-drag";
  import { fileMentionTarget } from "../conversation/lib/markdown-text";
  import { dictation } from "../../lib/dictation.svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { getOwnerWindow } from "../../lib/owner-window";
  import { sessionTitle } from "../../lib/sessionUtils";
  import { otherSearchFoldersOfRun } from "../../lib/search-folders";
  import { useComposerVoice } from "./lib/composer-voice.svelte";
  import { formatReleaseTime } from "../conversation/lib/queued-prompts";
  import { busyPlaceholder, otherPerson } from "../presence/lib/actor-name";
  import { useComposerFocus } from "./lib/composer-focus.svelte";
  import { pendingPlanForPrompt } from "./lib/pending-plan";
  import { permissionForFeedback } from "./lib/pending-permission";
  import {
    pendingQuestionForPrompt,
  } from "./lib/pending-question";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { hostPolicy } from "@solus/client-core/host-policy";
  import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";
  import { useComposerFold } from "./lib/composer-fold.svelte";
  import { useSkyScene } from "../../lib/sky-scene.svelte";
  import { canDriveSession, sessionComposerMode, SUGGEST_ONLY_REASON, VIEW_ONLY_REASON } from "../../contexts/sharing/resource-roles";

  import type { Snippet } from "svelte";
  import { checkoutGit, checkoutPlace, runHost, workingPlace, isChatRun, checkoutHost } from "../../contexts/workspace/run-location";

  interface Props {
    active: boolean;
    maxHeight?: number;
    spacious?: boolean;
    onSent?: () => void;
    sessionId: string | null;
    tabId?: string;
    isPrimary?: boolean;
    paneId?: string;
    run?: RunConfig;
    onRun?: (next: RunConfig) => void;
    draftId?: string;
    pluginCommands?: PluginCommandsResult;
    prompt: Prompt;
    onDispatch?: (text: string, delivery: PromptDelivery) => boolean;
    onDispatchInBackground?: (text: string) => boolean;
    boundWorkId?: string | null;
    onUnbindWork?: () => void;
    collapseWhenIdle?: boolean;
    readOnlyReason?: string | null;
    idlePlaceholder?: string;
    leadingActions?: Snippet<[() => void, () => void]>;
  }
  let {
    active,
    maxHeight = 140,
    spacious = false,
    onSent,
    sessionId,
    tabId,
    isPrimary = false,
    paneId,
    run,
    onRun,
    draftId,
    pluginCommands: suppliedPluginCommands,
    prompt = $bindable(),
    onDispatch,
    onDispatchInBackground,
    boundWorkId: draftBoundWorkId,
    onUnbindWork,
    collapseWhenIdle = true,
    readOnlyReason: suppliedReadOnlyReason = null,
    idlePlaceholder,
    leadingActions,
  }: Props = $props();


  const theme = getSettingsContext();
  const ownerWindow = getOwnerWindow();
  const sky = useSkyScene(() => theme.skySceneChoice);
  const sendSky = $derived(theme.showsSidebarSky ? sky.current : undefined);
  const agent = getAgentContext();
  const voiceHost = $derived(hosts.transcription);
  const voiceReady = $derived(voiceHost?.voiceReady ?? false);
  const session = getWorkspaceContext();
  const sessions = getSessionRecords();
  const statusBar = getStatusBarContext();
  const router = session.router;

  const sess = $derived(sessionId ? sessions.byId[sessionId] : undefined);
  const composerLabel = $derived(sess ? `Message ${sessionTitle(sess)}` : undefined);
  const targetTabId = $derived(
    sessionId ? session.tabIdForSession(sessionId, tabId) : undefined,
  );
  const isFocusedPaneComposer = $derived(
    session.focusedComposerPaneId === (paneId ?? router.leadingPane.id),
  );
  const receivesFocusedInput = $derived(
    isFocusedPaneComposer || (isPrimary && session.focusedChatTabId === null),
  );
  const pendingPlan = $derived(
    pendingPlanForPrompt(sess, session.planStore.plans),
  );
  const pendingQuestion = $derived(pendingQuestionForPrompt(sess));
  const permissionTakesFeedback = $derived(permissionForFeedback(sess) !== null);
  const hasKeyboard = $derived(runtime.hasKeyboardPointer);
  const isTouch = $derived(runtime.isTouchDevice);
  const isBusy = $derived(
    sess?.status === "running" || sess?.status === "connecting",
  );
  const isConnecting = $derived(sess?.status === "connecting");
  const activeProvider = $derived(run?.provider ?? theme.activeAgent);
  const defaultIdlePlaceholder = $derived(
    isChatRun(run)
      ? "Ask anything"
      : "Plan, Build, Automate · @ files, / commands, # references",
  );
  const canSteer = $derived(!!sess && isSteerableStatus(sess.status));
  const composerMode = $derived(sess ? sessionComposerMode(runHost(sess.run), sess.id) : "prompt");
  const readOnlyReason = $derived(
    suppliedReadOnlyReason ??
      sess?.readOnlyReason ??
      (composerMode === "view" ? VIEW_ONLY_REASON : null),
  );
  const isReadOnly = $derived(!!readOnlyReason);
  const ownsComposerShortcuts = $derived(
    active &&
      isFocusedPaneComposer &&
      (paneId !== undefined || isPrimary) &&
      !!run &&
      !isReadOnly,
  );
  const attachments = $derived(prompt.attachments);

  function removeAnnotationMark(attachmentId: string, markId: string) {
    const index = attachments.findIndex((a) => a.id === attachmentId);
    if (index === -1) return;
    const next = removeMarkFromAttachment(attachments[index], markId);
    if (next) attachments[index] = next;
    else attachments.splice(index, 1);

    const page = parseAnnotationAttachmentId(attachmentId);
    if (!page) return;
    void browserStore
      .annotate(browserStore.keyOf(page.serverId, page.browserPageId), {
        kind: "remove",
        annotationId: markId,
      })
      .catch(() => {});
  }
  const pluginCommands = $derived(
    suppliedPluginCommands ?? sess?.pluginCommands ?? session.pluginCommands,
  );
  const composerCwd = $derived(
    checkoutGit(run)?.worktreePath ??
      checkoutPlace(run)?.path ??
      statusBar.ctxForRun(run).workingDirectory,
  );
  const composerServerId = $derived(
    runHost(run) ?? session.fallbackServerId,
  );
  const composerFolders = $derived(otherSearchFoldersOfRun(run, sess, projectsStore));
  const attachmentHost = $derived({
    serverId: composerServerId ?? LOCAL_SERVER_ID,
    ctx: (targetTabId ?? draftId)
      ? session.ctxFor((targetTabId ?? draftId)!)
      : session.ctxForDirectory(composerCwd),
  });
  const clientShell = getClientShellContext();
  const canPreviewLocalImages = $derived(
    clientShell.supportsLocalAttachments && hostPolicy.isClientMachine(attachmentHost.serverId),
  );

  let camera = $state.raw<{ prompt: Prompt; serverId: string } | null>(null);

  const cameraActive = $derived(
    active && !isReadOnly && camera?.prompt === prompt && camera.serverId === attachmentHost.serverId &&
      canDriveSession(camera.serverId, sessionId, "drive.attach"),
  );
  $effect(() => {
    if (camera && !cameraActive) camera = null;
  });

  function openCamera() {
    camera = { prompt, serverId: attachmentHost.serverId };
  }

  function closeCamera() {
    camera = null;
    if (active) refocusComposer();
  }

  async function editDraftImage(attachment: Attachment, render: () => Promise<Blob>) {
    const owner = prompt;
    const { serverId, ctx } = attachmentHost;
    const sourceId = targetTabId ?? draftId;
    const api = serverConnections.apiFor(serverId);
    await saveDraftImageEdit({
      attachment,
      attachments: owner.attachments,
      serverId,
      render,
      isCurrent: () => prompt === owner && attachmentHost.serverId === serverId &&
        (targetTabId ?? draftId) === sourceId && !isReadOnly,
      upload: async (name, dataUrl) => {
        const capabilities = await serverConnections.capabilitiesFor(serverId);
        if (capabilities.attachUpload !== true) return undefined;
        return api.attachUpload(ctx, { name, mime: "image/png", dataUrl });
      },
    });
  }


  function insertPastedText(attachmentId: string, text: string) {
    attachmentUploads.cancel(attachmentId);
    const index = attachments.findIndex((a) => a.id === attachmentId);
    if (index !== -1) attachments.splice(index, 1);
    composerEl?.insertText(text);
  }

  const inputText = $derived(prompt.text);

  let frozenText = $state(untrack(() => prompt.text));
  $effect(() => {
    if (!active) frozenText = untrack(() => prompt.text);
  });
  const editorValue = $derived(active ? prompt.text : frozenText);
  let composerEl: ReturnType<typeof DeferredPromptEditor> | null = $state(null);
  let autocompletePrompt = untrack(() => prompt);
  $effect(() => {
    const nextPrompt = prompt;
    if (nextPrompt === autocompletePrompt) return;
    autocompletePrompt = nextPrompt;
    untrack(() => composerEl?.clearCompletions());
  });
  let composerRootEl = $state<HTMLElement | null>(null);

  const agentHost = $derived(run ? runHost(run) : undefined);
  const connectAgent = $derived(
    sendsOrConnects({ needsConnection: agentNeedsConnection(agentHost, activeProvider, composerCwd), isBusy }) === "connect" ? seatProviderOf(activeProvider) : null,
  );


  const voice = dictation;
  const voiceOwnerId = $props.id();
  const keyOwnerId = $derived(`composer:${targetTabId ?? draftId ?? voiceOwnerId}`);
  const advanceCombo = $derived(
    sess && !onDispatch && !onDispatchInBackground && !isSessionBusyStatus(sess.status) &&
    !sess.queueHeld && !sess.outboundPrompts.some((entry) => !!entry.queueId) &&
    !pendingPlan && !pendingQuestion && !permissionTakesFeedback && composerMode !== "suggest"
      ? effectiveCombo("composer.send-and-next", theme.keybindings) : null,
  );
  let composing = $state(false);
  const skillPicker = useComposerSkills(() => ({
    sourceId: targetTabId ?? draftId, run, provider: activeProvider, folders: composerFolders,
    questionId: pendingQuestion?.questionId, active,
  }));
  const commands = useComposerCommands(() => ({
    deferSend: (send): boolean => composerVoice.deferSend(send),
    isReadOnly, suggestsOnly: composerMode === "suggest", isConnecting, isTouch, run, prompt, sessionId, targetTabId,
    draftId, keyOwnerId, composerCwd, pluginCommands, onDispatch, onDispatchInBackground, advanceCombo,
    onSent, editor: composerEl, refocusComposer, insertingSkill: skillPicker.inserting, connectsFirst: !!connectAgent,
  }));
  const { handleSend, handleSolusCommand, attachResource, stopRun, handleKeyDown, handleEditorChange, handlePaste } = commands;

  const composerVoice = useComposerVoice({
    ownerId: () => `composer:${targetTabId ?? draftId ?? voiceOwnerId}`,
    prompt: () => prompt,
    attachmentHost: () => attachmentHost,
    canAttach: () => !pendingPlan && !pendingQuestion && !permissionTakesFeedback && composerMode === "prompt" &&
      canDriveSession(attachmentHost.serverId, sessionId, "drive.attach"),
    provider: () => activeProvider,
    model: () => run?.modelConfig.modelId,
    cwd: () => checkoutGit(run)?.repoRoot ?? composerCwd,
    sendRecording: () => handleSend(),
    active: () => active,
    isPrimary: () => isPrimary,
    isReadOnly: () => isReadOnly,
    isConnecting: () => isConnecting,
    isBusy: () => isBusy,
    text: () => inputText,
    editor: () => composerEl,
    composing: () => composing,
    preparation: () => attachmentUploads.preparation(attachmentHost.serverId, attachmentHost.ctx),
    uploading: () => attachmentUploads.isUploading(attachments),
    send: (): boolean => commands.handleSend("steer", { refocus: false }),
  });
  const voiceModeEnabled = $derived(theme.voiceModeEnabled && !composerVoice.canRecord);
  const ownsVoice = $derived(composerVoice.ownsVoice);
  const voiceState = $derived(composerVoice.state);
  const isListening = $derived(composerVoice.isListening);
  const hasPartialTranscript = $derived(
    ownsVoice && voice.mode === "message" && voiceState !== "idle" &&
      !!(voice.partialTranscript.stable || voice.partialTranscript.tentative),
  );
  const backgroundVoiceState = $derived(
    !ownsVoice && voice.messageOwner?.startsWith("composer:") &&
      voice.isMessageInFlight(voice.messageOwner)
      ? (voice.starting ? "recording" : voice.state) : "idle",
  );
  const voiceControlState = $derived(
    !active ? "idle" : backgroundVoiceState === "idle" ? composerVoice.controlState : backgroundVoiceState,
  );
  const meterFillsRow = $derived(active && (isListening || backgroundVoiceState === "recording"));
  const waitingToSend = $derived(composerVoice.waitingToSend);
  const micHoldsBarOpen = $derived(composerVoice.holdsBarOpen);
  const claimVoice = composerVoice.claim;
  const toggleVoice = composerVoice.toggle;


  let actionsWidth = $state(0);
  let actionsHeight = $state(0);

  const fold = useComposerFold({
    root: () => composerRootEl,
    tabId: () => targetTabId,
    enabled: () => collapseWhenIdle,
    loading: () => !!sess?.loadingHistory,
    recording: () => micHoldsBarOpen || meterFillsRow,
    claimVoice: () => claimVoice(true),
  });
  const isCollapsed = $derived(fold.collapsed);


  let editorHasText = $state(untrack(() => inputText.trim().length > 0));
  const typingServerId = $derived(runHost(sess?.run));
  const typingSessionId = $derived(sess?.id);
  $effect(() => {
    if (!active || !editorHasText) return;
    const serverId = typingServerId;
    const roomSessionId = typingSessionId;
    return () => untrack(() => presenceStore.stopTyping(serverId, roomSessionId));
  });
  function handlePromptChange(md: string) {
    handleEditorChange(md);
    if (active && md.trim()) presenceStore.noteTyping(runHost(sess?.run), sess?.id);
  }
  const planRefs = $derived(prompt.planRefs);
  const workRefs = $derived(prompt.workRefs);
  const sessionRefs = $derived(prompt.sessionRefs);
  const hasContent = $derived(
    editorHasText ||
      attachments.length > 0 ||
      vaultSecrets.has(keyOwnerId) ||
      planRefs.length > 0 ||
      workRefs.length > 0 ||
      sessionRefs.length > 0,
  );
  const recordingAudio = $derived(ownsVoice && voice.rawAudio && voiceState === "recording");
  const canSend = $derived(
    !isConnecting && !isReadOnly && !waitingToSend && !(ownsVoice && voice.starting) &&
      (recordingAudio || (hasContent && voiceState === "idle")),
  );
  const stopsRun = $derived(!isReadOnly && isBusy && !hasContent && !recordingAudio);
  const boundWork = $derived.by(() => {
    const workId = sess?.boundWorkId ?? draftBoundWorkId;
    return workId ? session.worksStore.get(workId) : null;
  });
  function unbindWork() {
    if (sess) sess.boundWorkId = null;
    else onUnbindWork?.();
    composerEl?.focus();
  }
  const isVoiceWaiting = $derived(
    voiceModeEnabled &&
      ownsVoice &&
      voiceHost?.voiceReady === true &&
      isBusy &&
      !isReadOnly &&
      voiceState === "idle",
  );
  const voiceModelTooltip = $derived.by(() => {
    if (voiceHost?.voiceReady) return null;
    const progressPct = voiceHost?.voiceProgressPct ?? null;
    if (voiceHost?.voiceStatus.state === "downloading" && progressPct !== null) {
      return `Downloading voice model - ${progressPct}%`;
    }
    if (voiceHost?.voiceStatus.state === "error")
      return "Voice model failed to download - retry in Settings";
    return "Voice model is preparing";
  });
  const voicePausedTooltip = $derived.by(() => {
    if (!voice.error) return null;
    if (voice.errorKind === "transient" && composerVoice.retryExhausted)
      return `Voice paused: ${voice.error}`;
    if (voice.errorKind && voice.errorKind !== "transient")
      return `Voice paused: ${voice.error}`;
    return null;
  });
  const idleVoiceTooltip = $derived(
    isReadOnly
      ? "Read-only session"
      : composerVoice.canRecord ? `Record audio to attach (${comboHint("voice.toggle-recorder")})`
      : (voiceModelTooltip ??
          voicePausedTooltip ??
          (isVoiceWaiting
            ? "Voice mode waiting..."
            : `Voice input (${comboHint("voice.toggle-recorder")})`)),
  );
  const isRateLimited = $derived(sess?.status === "rate_limited");
  const resetsAt = $derived(sess?.rateLimitInfo?.resetsAt);
  const hasQueuedPrompts = $derived((sess?.outboundPrompts.length ?? 0) > 0);
  const othersTurn = $derived(sess ? otherPerson(
    presenceStore.sessionRoom(runHost(sess.run), sess.id)?.activeTurn?.author,
    presenceStore.currentUserId(runHost(sess.run)),
  ) : null);

  const placeholder = $derived(
    isReadOnly
      ? (readOnlyReason ?? "This session is read-only.")
      : composerMode === "suggest"
        ? SUGGEST_ONLY_REASON
      : isConnecting
        ? "Initializing..."
        : hasPartialTranscript
          ? ""
        : voiceControlState === "recording"
          ? voice.rawAudio ? "Recording audio…" : "Listening..."
        : voiceControlState === "transcribing"
          ? voice.rawAudio ? "Attaching audio…" : "Transcribing..."
          : pendingPlan
            ? "Send feedback to revise the pending plan..."
            : pendingQuestion
              ? "Send a note to answer the pending question..."
              : permissionTakesFeedback
                ? "Send feedback to deny this request..."
                : isRateLimited
                ? resetsAt
                  ? `Add to the queue — rate limited until ${formatReleaseTime(resetsAt)}`
                  : "Add to the queue — rate limited"
                : hasQueuedPrompts
                  ? "Add to the queue..."
                  : isBusy
                    ? voiceModeEnabled && ownsVoice
                      ? "Waiting for Claude..."
                      : canSteer
                        ?
                          busyPlaceholder(othersTurn, hasKeyboard)
                        : "Type to queue a message..."
                    : (idlePlaceholder ?? defaultIdlePlaceholder),
  );


  function refocusComposer() {
    if (isPrimary) requestInputFocus();
    else composerEl?.focus();
  }

  useComposerFocus({
    active: () => active,
    isPrimary: () => isPrimary,
    isReadOnly: () => isReadOnly,
    ownsVoice: () => ownsVoice,
    voiceState: () => voiceState,
    isListening: () => isListening,
    session: () => sess,
    editor: () => composerEl,
    prompt: () => prompt,
    tabId: () => targetTabId,
    receivesFocusedInput: () => receivesFocusedInput,
    isFocusedPaneComposer: () => isFocusedPaneComposer,
    refocusComposer,
  });


  function cycleModel() {
    if (!run) return;
    const metadata = agent.metadata[activeProvider] ?? agent.activeMetadata;
    const models = metadata?.models;
    if (!models || models.length === 0) return;
    const nextModelId = cycledModelId(run, models, metadata?.defaultModel ?? null, activeProvider, metadata?.modelProfiles);
    if (!nextModelId) return;
    const nextConfig = session.config.configureModel(run.modelConfig, { modelId: nextModelId }, run.provider ?? theme.activeAgent);
    if (onRun) onRun({ ...run, modelConfig: { ...run.modelConfig, ...nextConfig } });
    else Object.assign(run.modelConfig, nextConfig);
    track("model_changed", { via: "keybinding" });
    refocusComposer();
  }
  function cyclePermissionMode() {
    if (!run) return;
    const mode = nextPermissionMode(run.permissionMode);
    if (onRun) onRun({ ...run, permissionMode: mode });
    else run.permissionMode = mode;
    track("permission_mode_set", { mode, via: "keybinding" });
    refocusComposer();
  }
  function cycleAgent() {
    if (!run) return;
    const enabledAgents = agent.agents.filter(
      (candidate) => agent.metadata[candidate.id]?.available === true,
    );
    if (enabledAgents.length <= 1) return;
    const current = run.provider ?? theme.activeAgent;
    const idx = enabledAgents.findIndex((candidate) => candidate.id === current);
    const next = enabledAgents[(idx + 1) % enabledAgents.length];
    if (sessionId) {
      session.config.switchActiveAgent(next.id, targetTabId, "keybinding");
    } else {
      onRun?.({
        ...run,
        provider: next.id,
        modelConfig: session.config.defaultModelConfigFor(next.id, run),
      });
    }
    refocusComposer();
  }
  function canAdjustEffort() {
    if (!ownsComposerShortcuts || composerMode !== "prompt" || voiceState !== "idle") return false;
    const { activeElement, body } = ownerWindow.document;
    if (activeElement === body) return true;
    if (activeElement?.closest("[data-composer-prompt]") && composerRootEl?.contains(activeElement)) return true;
    return !!targetTabId && !activeElement?.closest('input, textarea, select, [contenteditable], [role="textbox"]') &&
      activeElement?.closest("[data-conversation-tab-id]")?.getAttribute("data-conversation-tab-id") === targetTabId;
  }
  function adjustEffort(step: -1 | 1) {
    if (!run) return;
    const host = hosts.get(runHost(run));
    const metadata = host.machineInfo?.agents.find((entry) => entry.id === activeProvider);
    if (!metadata) return;
    const provider = agentForProject(metadata, checkoutGit(run)?.repoRoot ?? composerCwd);
    const model = run.modelConfig.modelId ?? provider.defaultModel;
    const policy = workPolicy(runHost(run), sess?.organizationId);
    if (policy?.providerDenial(activeProvider) || policy?.modelDenial(activeProvider, model)) return;
    const next = stepReasoningEffort(provider, model, run.modelConfig.reasoningEffort, step);
    if (!next) return;
    if (onRun) onRun({ ...run, modelConfig: { ...run.modelConfig, reasoningEffort: next } });
    else if (targetTabId) session.updateModelConfig({ reasoningEffort: next }, targetTabId, "keybinding");
  }
  useKeybinding("global.lower-effort", () => adjustEffort(-1), { enabled: canAdjustEffort });
  useKeybinding("global.raise-effort", () => adjustEffort(1), { enabled: canAdjustEffort });
  useKeybinding("global.cycle-model", cycleModel, {
    enabled: () => ownsComposerShortcuts,
  });
  useKeybinding("global.cycle-perm-mode", cyclePermissionMode, {
    enabled: () => ownsComposerShortcuts,
  });
  useKeybinding("global.cycle-agent", cycleAgent, {
    enabled: () => ownsComposerShortcuts,
  });
  const ownsStashShortcuts = $derived(ownsComposerShortcuts && !hosts.get(attachmentHost.serverId).me.isGuest);
  const stash = usePromptStash({
    sourceId: () => targetTabId ?? draftId,
    target: () => {
      if (!active || isReadOnly || voiceState !== "idle" || hosts.get(attachmentHost.serverId).me.isGuest) return null;
      const key = currentPromptStashKey(sess?.organizationId ?? serversStore.activeOrganizationId);
      return key ? { ...attachmentHost, prompt, key } : null;
    },
    ownsShortcuts: () => ownsStashShortcuts,
    canStash: () => !pendingQuestion,
    updateEditor: (text) => {
      if (text) composerEl?.setValueAndCursor(text, false);
      else composerEl?.clearEditor();
      editorHasText = !!text.trim();
      refocusComposer();
    },
  });
  useKeybinding("global.prompt-stash", stash.shortcut, {
    enabled: () => ownsStashShortcuts &&
      (!isEditableTarget(ownerWindow.document.activeElement) || !!composerRootEl?.contains(ownerWindow.document.activeElement)),
  });
  useKeybinding(
    "global.run-picker",
    () => {
      composerEl?.focus();
      window.dispatchEvent(
        new CustomEvent("solus:toggle-run-picker", {
          detail: { paneId: paneId ?? null },
        }),
      );
    },
    { enabled: () => ownsComposerShortcuts && (!!draftId || !!targetTabId) },
  );

  function handleRefsChange(
    nextPlanRefs: PlanReference[],
    nextWorkRefs: WorkReference[],
    nextSessionRefs: SessionReference[],
  ) {
    if (nextPlanRefs.length || prompt.planRefs.length)
      prompt.planRefs = nextPlanRefs;
    if (nextWorkRefs.length || prompt.workRefs.length)
      prompt.workRefs = nextWorkRefs;
    if (nextSessionRefs.length || prompt.sessionRefs.length)
      prompt.sessionRefs = nextSessionRefs;
  }

  export function focus() {
    composerEl?.focus();
  }

</script>

<div
  bind:this={composerRootEl}
  class="flex flex-col w-full relative {leadingActions ? (spacious ? 'pl-1.5' : 'pl-2.5') : ''}"
  style="contain:layout"
  oncompositionstart={() => composing = true}
  oncompositionend={() => composing = false}
  onfocusin={fold.handleFocusIn}
  onfocusout={fold.handleFocusOut}
>
  {#if boundWork}
    <div class="flex pt-1.5" inert={waitingToSend}>
      <div
        class="inline-flex items-center gap-1.5 rounded-lg bg-(--solus-accent-light) px-2 py-1 text-xs font-medium text-(--solus-accent) max-w-full"
        data-testid="bound-work-chip"
      >
        <span class="opacity-70 shrink-0">Working on:</span>
        <span class="truncate">{boundWork.title}</span>
        <button
          type="button"
          class="shrink-0 flex items-center justify-center rounded hover:bg-(--solus-accent-border) -mr-0.5 p-0.5"
          onclick={unbindWork}
          aria-label="Stop working on this work"
          title="Unbind"
        >
          <XIcon size={11} />
        </button>
      </div>
    </div>
  {/if}

  {#if commands.mcpPrompts?.form}
    {@const mcpPrompts = commands.mcpPrompts}
    {@const promptForm = commands.mcpPrompts.form}
    {#await import("./PromptArgumentForm.svelte") then { default: PromptArgumentForm }}
      {#key promptForm.prompt.command}
        <PromptArgumentForm
          title={promptForm.prompt.command}
          description={promptForm.prompt.description ?? promptForm.prompt.title}
          fields={promptForm.prompt.arguments}
          initialValues={promptForm.values}
          isSubmitting={promptForm.isSending}
          error={promptForm.error}
          onSubmit={mcpPrompts.submitForm}
          onClose={mcpPrompts.closeForm}
        />
      {/key}
    {/await}
  {/if}

  {#if commands.resourceTemplateForm}
    {@const templateForm = commands.resourceTemplateForm}
    {#await import("./PromptArgumentForm.svelte") then { default: PromptArgumentForm }}
      {#key templateForm.template.uriTemplate}
        <PromptArgumentForm
          title={templateForm.template.uriTemplate}
          description={templateForm.template.description ?? templateForm.template.title ?? templateForm.template.name}
          fields={templateForm.fields}
          submitLabel="Attach"
          onSubmit={commands.submitResourceTemplate}
          onClose={commands.closeResourceTemplate}
        />
      {/key}
    {/await}
  {/if}

  {#if pastedKeys.has(keyOwnerId)}
    <div class="pt-2" inert={waitingToSend}>
      <PastedKeyChips
        ownerId={keyOwnerId}
        onSecure={() => void commands.securePastedKeys()}
        onPasteAsText={commands.pastePastedKeyAsText}
        onDone={refocusComposer}
      />
    </div>
  {/if}

  {#if vaultSecrets.has(keyOwnerId)}
    <div class="pt-2" inert={waitingToSend}>
      <VaultSecretChips ownerId={keyOwnerId} onDone={refocusComposer} />
    </div>
  {/if}

  {#if vaultSecrets.dialogOwnerId === keyOwnerId}
    {#await import("./VaultSecretDialog.svelte") then { default: VaultSecretDialog }}
      <VaultSecretDialog
        serverId={attachmentHost.serverId}
        ownerId={keyOwnerId}
        onAttach={commands.attachVaultSecret}
        onOpenVaultSettings={() => {
          settingsHost.pick(attachmentHost.serverId);
          session.showSettings("vault");
        }}
        onClose={() => {
          vaultSecrets.closeDialog();
          refocusComposer();
        }}
      />
    {/await}
  {/if}

  {#if attachments.length > 0}
    <div class="pt-2" inert={waitingToSend}>
      <AttachmentChips
        {attachments}
        tabId={targetTabId}
        host={attachmentHost}
        localImagePaths={canPreviewLocalImages}
        showImagePreview={active}
        onEditImage={isReadOnly ? undefined : editDraftImage}
        onInsertPastedText={isReadOnly ? undefined : insertPastedText}
        onClosePreview={refocusComposer}
        onRemove={(id) => {
          const index = attachments.findIndex((a) => a.id === id);
          if (index !== -1) attachments.splice(index, 1);
        }}
        onRemoveMark={removeAnnotationMark}
      />
    </div>
  {/if}
  {#if stash.open && composerRootEl}
    <ComposerStash {stash} anchor={composerRootEl} refocus={refocusComposer} />
  {/if}

  {#if cameraActive}
    <ComposerCamera
      onClose={closeCamera}
      onPhoto={(photo) => {
        if (!cameraActive) return;
        const { serverId, ctx } = attachmentHost;
        void attachmentUploads.prepare(serverId, ctx, () => commands.attachFiles([photo]));
        closeCamera();
      }}
    />
  {/if}

  {#if leadingActions}
    <div
      class="relative flex w-full flex-col"
      style:--composer-actions-width="{actionsWidth}px"
      style:--composer-actions-height="{actionsHeight}px"
    >
      <div class="min-w-0 pr-1.5">
        {@render editor()}
      </div>
      <div
        data-composer-toolbar
        class="grid -ml-2.5 {isCollapsed
          ? 'invisible grid-rows-[0fr]'
          : 'visible grid-rows-[1fr]'}"
        inert={isCollapsed || meterFillsRow || waitingToSend}
      >
        <div class="min-h-0 overflow-hidden">
          <div
            class="flex items-center pr-[calc(var(--composer-actions-width)_+_0.5rem)] min-h-(--composer-actions-height) {meterFillsRow ? 'invisible' : ''}"
          >
            {@render leadingActions(openCamera, () => vaultSecrets.openDialog(keyOwnerId))}
          </div>
        </div>
      </div>
      <div
        data-composer-actions
        bind:clientWidth={actionsWidth}
        bind:clientHeight={actionsHeight}
        class="absolute bottom-0 right-0 flex shrink-0 items-center justify-end gap-1 pointer-coarse:gap-2 {meterFillsRow ? 'left-0' : ''}"
      >
        {@render actionButtons()}
      </div>
    </div>
  {:else}
    <div class="flex items-end w-full gap-2">
      <div class="flex-1 min-w-0">
        {@render editor()}
      </div>
      <div
        class="flex shrink-0 items-center gap-1 pb-1.5 pointer-coarse:gap-2"
      >
        {@render actionButtons()}
      </div>
    </div>
  {/if}
</div>

{#snippet actionButtons()}
  {@render voiceButtons()}
  {#if voiceControlState !== "recording" || stopsRun || recordingAudio}
    {@render sendButton()}
  {/if}
{/snippet}

{#snippet editor()}
  <div
    data-composer-prompt
    class="[--plain-editor-font-size:var(--solus-prompt-font-size)] [font-family:var(--solus-prompt-font-family)] [--plain-editor-line-height:1.625] [--solus-font-weight-body:var(--solus-font-weight-user-content)] {isCollapsed
      ? attachments.length > 0
        ? '[--plain-editor-padding:0.5rem_calc(var(--composer-actions-width)_+_0.5rem)_0.25rem_0]'
        : spacious
          ? '[--plain-editor-padding:1rem_calc(var(--composer-actions-width)_+_0.5rem)_0.25rem_0]'
          : '[--plain-editor-padding:0.9375rem_calc(var(--composer-actions-width)_+_0.5rem)_0.25rem_0]'
      : spacious
        ? attachments.length > 0
          ? '[--plain-editor-padding:0.5rem_0_1.25rem_0]'
          : '[--plain-editor-padding:1.25rem_0_1.25rem_0]'
        : attachments.length > 0
          ? '[--plain-editor-padding:0.5rem_0_0.9375rem_0]'
          : '[--plain-editor-padding:0.9375rem_0]'}"
  >
    <div
      inert={waitingToSend && !composing}
      use:fileDrag={(target) => {
        const fileRef = target.getAttribute("data-file-ref");
        return fileRef ? { ...attachmentHost, path: fileMentionTarget(fileRef).path } : null;
      }}
      class="[&_.cm-content]:min-w-0 [&_.cm-placeholder]:inline-block! [&_.cm-placeholder]:max-w-full [&_.cm-placeholder]:overflow-hidden [&_.cm-placeholder]:text-ellipsis [&_.cm-placeholder]:whitespace-nowrap [&_.cm-placeholder]:align-bottom"
    >
      <DeferredPromptEditor
        bind:this={composerEl}
        defer={!draftId}
        holdMount={!active || (!draftId && (!targetTabId || (isPrimary && !session.showsConversation) || !!sess?.loadingHistory))}
        value={editorValue}
        historyKey={sessionId || draftId ? JSON.stringify([composerServerId, run && checkoutHost(run), sessionId, draftId]) : undefined}
        onValueChange={handlePromptChange}
        onEmptyChange={(empty) => (editorHasText = !empty)}
        {pluginCommands}
        {skillPicker}
        onCommandsOpen={suppliedPluginCommands ? undefined : () => void session.lifecycle.refreshOldPluginCommands(targetTabId)}
        provider={activeProvider}
        tabId={targetTabId}
        serverId={run ? checkoutHost(run) : undefined}
        projectReferenceRun={run}
        sessionId={sessionId ?? undefined}
        workingDirectory={composerCwd}
        otherFolders={composerFolders}
        onRefsChange={handleRefsChange}
        includeSolusCommands
        onSolusCommand={handleSolusCommand}
        onMcpPrompt={commands.mcpPrompts?.choose}
        onResource={attachResource}
        onKeyDown={handleKeyDown}
        onPaste={(event, paste) => attachmentUploads.prepare(attachmentHost.serverId, attachmentHost.ctx, () => handlePaste(event, paste))}
        {placeholder}
        ariaLabel={composerLabel}
        readOnly={isReadOnly}
        disabled={isReadOnly || micHoldsBarOpen || (waitingToSend && !composing)}
        voicePartial={hasPartialTranscript ? voice.partialTranscript : null}
        maxHeight={maxHeight}
      />
    </div>
  </div>
{/snippet}

{#snippet sendButton()}
  {#if connectAgent && agentHost && (targetTabId ?? draftId)}
    <ConnectToSendButton serverId={agentHost} provider={connectAgent} sourceId={(targetTabId ?? draftId)!} />
  {:else}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <button
            {...tooltipProps}
            onmousedown={(event) => { if (isCollapsed && !stopsRun) event.preventDefault(); }}
            onclick={() => (stopsRun ? stopRun() : recordingAudio ? voice.stop(true) : handleSend("steer", { refocus: !isCollapsed }))}
            disabled={!canSend && !stopsRun}
            data-testid={stopsRun ? "stop-button" : "send-button"}
            data-send-sky={stopsRun ? undefined : sendSky}
            aria-label={stopsRun
              ? "Stop this run"
              : canSteer
                ? othersTurn ? `Queue after ${othersTurn.displayName}'s turn` : "Steer the live turn"
                : "Send message"}
            class="group pointer-coarse:tap-area flex size-[1.875rem] shrink-0 items-center justify-center rounded-lg transition-[background-color,box-shadow,transform,filter,opacity] duration-150 enabled:active:scale-[0.96] {stopsRun
              ? 'text-white'
              : sendSky
                ? 'disabled:cursor-default'
                : canSend
                  ? 'bg-(--solus-accent) text-(--solus-text-on-accent) shadow-[0_0.25rem_0.75rem_-0.375rem_var(--solus-send-glow)] hover:shadow-[0_0.3125rem_0.875rem_-0.375rem_var(--solus-send-glow)]'
                  : 'cursor-default bg-(--solus-surface-active) text-(--solus-text-tertiary)'}"
          >
            {#if stopsRun}
              <span class="flex size-6 items-center justify-center rounded-md bg-(--solus-stop-bg)/85 transition-colors duration-150 group-hover:bg-(--solus-stop-bg)">
                <StopIcon size={12} fill="currentColor" strokeWidth={0} />
              </span>
            {:else if canSteer && canSend && !othersTurn}
              <ArrowBendDownRightIcon size={14} strokeWidth={3} />
            {:else}
              <ArrowUpIcon size={14} strokeWidth={3} />
            {/if}
          </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content
        value={stopsRun
          ? { label: "Stop this run", shortcut: comboHint("conversation.interrupt") }
          : !canSend
          ? null
          : canSteer && !othersTurn
            ? {
                label: `Steer this response · Queue next with ${isMac ? "⌥" : "Alt+"}Enter`,
                shortcut: "Enter",
              }
            : isBusy
              ? "Queue message (Enter)"
              : onDispatchInBackground
                ? `Send (Enter) · Start in the background and keep composing (${isMac ? "⌘" : "Ctrl+"}Enter)`
                : advanceCombo
                  ? `Send (Enter) · Send and open next session (${formatComboText(advanceCombo)})`
                  : "Send (Enter)"}
      />
    </TooltipUI.Root>
  {/if}
{/snippet}

{#snippet voiceButtons()}
  <RecordingControls
    variant="bar"
    state={voiceControlState}
    rmsRef={voice.rmsRef}
    waiting={isVoiceWaiting}
    rawAudio={voiceControlState === "idle" ? composerVoice.canRecord : voice.rawAudio}
    showMic={composerVoice.canRecord || (voiceHost?.transcribes === true && !isTouch)}
    disabled={isConnecting || isReadOnly || (!composerVoice.canRecord && !voiceReady)}
    progressPct={!composerVoice.canRecord && !voiceReady ? voiceHost?.voiceProgressPct ?? null : null}
    idleTooltip={idleVoiceTooltip}
    onCancel={composerVoice.cancel}
    onConfirm={() => voice.stop()}
    onToggle={toggleVoice}
  />
{/snippet}
