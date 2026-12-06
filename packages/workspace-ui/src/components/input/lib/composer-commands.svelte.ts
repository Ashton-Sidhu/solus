import { getWorkspaceContext, getSettingsContext, getClientShellContext, resourceAttachments } from '../../../contexts';
import { openAgentConnect } from '../../../contexts/seats/agent-connection'
import type { Attachment, Prompt, PromptDelivery, RunConfig, PluginCommandsResult } from '@solus/contracts/types';
import type PromptEditor from '../../ui/PromptEditor.svelte';
import { CODEX_SLASH_COMMANDS, SLASH_COMMANDS, slashCommandAppliesTo, type SlashCommand } from '../slash-commands';
import { parseAgentAuthCommand } from '@solus/contracts/agent-auth';
import { createGoalCommand } from './goal-command';
import { loadPromptHistory, savePromptToHistory } from './prompt-history';
import { pendingPlanForPrompt } from './pending-plan';
import { pendingQuestionForPrompt, answersForQuestionNote, promptHasMoreThanText } from './pending-question';
import { isTextOnly, permissionForFeedback, promptSendPath, type PermissionFeedbackTarget } from './pending-permission';
import { requestInputFocus } from '../../../lib/inputFocus';
import { isMac } from '../../../lib/keybindings/match';
import { toasts } from '../../../lib/toasts';
import { parseAttachmentClipboardHtml, refsMatchHost } from '@solus/client-core/attachment-clipboard';
import { reattachedAttachment } from '../../../lib/attachment-clipboard';
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host';
import { hostPolicy } from '@solus/client-core/host-policy';
import { serverConnections } from '@solus/client-core/server-connections';
import {
  clipboardMedia,
  isLargePaste,
  pastedImageAttachment,
  pastedTextFile,
  readFileDataUrl,
  uploadPastedImage,
} from './attachment-upload';
import { attachmentKind } from '@solus/contracts/media-types';
import { uuid } from '@solus/contracts/uuid';
import { attachmentUploads, uploadFileObjects } from './attachment-uploads.svelte';
import type { AttachedIntegrationResource, IntegrationResource, IntegrationResourceTemplate } from '@solus/contracts/integration-types';
import type { ArgumentField, ArgumentValue } from '@solus/client-core/integration-prompts';
import { codebaseOf, runHost, runDirectoryName } from '../../../contexts/workspace/run-location';
import { suggestionsStore } from '../../../contexts/sharing/suggestions.store.svelte';
import { connectRequestStore } from '../../../contexts/connections/connect-request.store.svelte';
import type { McpPromptComposer } from './mcp-prompt-composer.svelte';

import type { ComposerPaste } from "./composer-clipboard";

interface ComposerCommandOptions {
  isReadOnly: boolean;
  suggestsOnly?: boolean;
  isConnecting: boolean;
  isTouch: boolean;
  run?: RunConfig;
  prompt: Prompt;
  sessionId: string | null;
  targetTabId?: string;
  draftId?: string;
  composerCwd: string;
  pluginCommands: PluginCommandsResult;
  onDispatch?: (text: string, delivery: PromptDelivery) => boolean;
  onDispatchInBackground?: (text: string) => boolean;
  onSent?: () => void;
  editor: ReturnType<typeof PromptEditor> | null;
  refocusComposer: () => void;
  connectsFirst?: boolean;
}

export function useComposerCommands(getOptions: () => ComposerCommandOptions) {
  const session = getWorkspaceContext();
  const theme = getSettingsContext();
  const clientShell = getClientShellContext();

  let promptHistory = $state<string[]>(loadPromptHistory(localStorage));
  let historyIndex = $state(-1);
  let savedInput = "";
  const feedbackInFlight = new Set<string>();

  function resetHistoryNavigation() {
    historyIndex = -1;
    savedInput = "";
  }

  function solusCommandFromInput(
    value: string,
  ): { cmd: SlashCommand; argument: string } | null {
    const provider = getOptions().run?.provider;
    for (const cmd of [...SLASH_COMMANDS, ...CODEX_SLASH_COMMANDS]) {
      if (!slashCommandAppliesTo(cmd, provider)) continue;
      if (!value.startsWith(cmd.command)) continue;
      if (SLASH_COMMANDS.includes(cmd) && cmd.providers && !parseAgentAuthCommand(value, provider)) continue;
      const rest = value.slice(cmd.command.length);
      if (rest && !/^[ \t\n]/.test(rest)) continue;
      return { cmd, argument: rest ? rest.slice(1) : "" };
    }
    return null;
  }

  function executeCommand(cmd: SlashCommand, argument = "") {
    const { isReadOnly, run, sessionId, targetTabId, draftId, composerCwd, refocusComposer } = getOptions();
    if (isReadOnly && !cmd.allowReadOnly) return;
    void cmd.run?.({
      api: session.apiForRun(run),
      argument,
      serverId: runHost(run),
      sessionId,
      draftId,
      provider: run?.provider ?? null,
      ipcContext: targetTabId
        ? session.ctxFor(targetTabId)
        : session.ctxForDirectory(composerCwd),
      clearCurrentConversation: () => {
        if (targetTabId) {
          session.clearTabToDraft(targetTabId, "keybinding");
        } else {
          session.drafts.openSessionDraft({ via: "keybinding" });
        }
      },
      addSystemMessage: (message) => {
        if (targetTabId) session.addSystemMessage(message, targetTabId);
        else toasts.info(message);
      },
      appendGlobalInstructions: (text) => {
        const existing = theme.extraInstructions.trim();
        theme.setPersonal(
          "extraInstructions",
          existing ? `${existing}\n\n${text}` : text,
        );
      },
      requestInputFocus: refocusComposer,
    });
  }

  function clearComposer() {
    const { prompt, editor: composerEl } = getOptions();
    prompt.text = "";
    composerEl?.clearEditor();
  }

  let mcpPrompts = $state<McpPromptComposer | null>(null);
  void import('./mcp-prompt-composer.svelte').then(({ useMcpPromptComposer }) => mcpPrompts = useMcpPromptComposer({
    serverId: () => runHost(getOptions().run),
    codebaseId: () => codebaseOf(getOptions().run),
    projectPath: () => getOptions().composerCwd || undefined,
    sessionId: () => getOptions().sessionId,
    draftId: () => getOptions().draftId,
    send: (text, attachments) => {
      getOptions().prompt.attachments.push(...attachments);
      return sendPrompt(text);
    },
    report: (message) => {
      const { targetTabId } = getOptions();
      if (targetTabId) session.addSystemMessage(message, targetTabId);
      else toasts.info(message);
    },
    openSignIn: (server) => {
      const { run, sessionId, refocusComposer } = getOptions();
      const serverId = runHost(run);
      if (serverId && sessionId) {
        connectRequestStore.requestIntegration(serverId, sessionId, server);
        refocusComposer();
        return;
      }
      toasts.info(`Sign in to ${server.integrationName} in Settings → Data connections to use its prompts.`);
      session.showSettings("mcp");
    },
    setComposerText: (text) => {
      const { prompt, editor: composerEl } = getOptions();
      prompt.text = text;
      composerEl?.setValueAndCursor(text);
    },
    clearComposer,
    refocus: () => getOptions().refocusComposer(),
  }));

  const handleGoalCommand = createGoalCommand({
    isReadOnly: () => getOptions().isReadOnly,
    targetTabId: () => getOptions().targetTabId,
    sendPrompt,
    clearComposer,
    refocusComposer: () => getOptions().refocusComposer(),
  });

  function handleSolusCommand(cmd: SlashCommand) {
    const { isReadOnly, prompt, refocusComposer, editor: composerEl } = getOptions();
    if (isReadOnly) return;
    if (cmd.insertTextOnSelect) {
      const text = cmd.insertTextOnSelect;
      prompt.text = text;
      composerEl?.setValueAndCursor(text);
      refocusComposer();
      return;
    }
    prompt.text = "";
    composerEl?.clearEditor();
    executeCommand(cmd);
  }


  function sendPrompt(
    text: string,
    options: {
      refocus?: boolean;
      delivery?: PromptDelivery;
      background?: boolean;
    } = {},
  ): boolean {
    const { prompt, sessionId, targetTabId, onDispatch, onDispatchInBackground, onSent, refocusComposer, editor: composerEl } = getOptions();
    const { attachments } = prompt;
    const sess = sessionId ? session.sessions.byId[sessionId] : undefined;
    const pendingPlan = pendingPlanForPrompt(sess, session.planStore.plans);
    const pendingQuestion = pendingQuestionForPrompt(sess);
    const feedbackTarget = permissionForFeedback(sess);
    const fallbackText = attachments.some(
      (attachment) =>
        attachment.type === "design-selection" &&
        Boolean(attachment.designData?.browserMarks?.length),
    )
      ? "Please address these UI concerns"
      : "See attached files";
    const path = promptSendPath({
      background: Boolean(options.background && onDispatchInBackground),
      delivery: options.delivery,
      hasPendingPlan: Boolean(pendingPlan),
      hasPendingQuestion: Boolean(pendingQuestion),
      hasFeedbackTarget: Boolean(feedbackTarget),
      hasTargetTab: Boolean(targetTabId),
    });
    let accepted = true;
    if (path === "background" && onDispatchInBackground) {
      accepted = onDispatchInBackground(text || fallbackText);
    } else if (path === "plan-feedback" && pendingPlan) {
      void session.rejectPlan(pendingPlan.id, text || fallbackText);
    } else if (path === "question-answer" && pendingQuestion && targetTabId) {
      const answered = session.controls.respondQuestion(
        targetTabId,
        pendingQuestion.questionId,
        answersForQuestionNote(pendingQuestion, text || fallbackText),
      );
      if (promptHasMoreThanText(prompt)) {
        void answered.then((ok) => {
          if (!ok) return;
          if (onDispatch) onDispatch(fallbackText, "steer");
          else session.dispatch.sendMessage(fallbackText, undefined, targetTabId, "steer");
        });
      }
    } else if (path === "permission-feedback" && feedbackTarget && targetTabId) {
      return sendPermissionFeedback(targetTabId, feedbackTarget, text, options.refocus !== false);
    } else if (onDispatch) {
      accepted = onDispatch(
        text || fallbackText,
        options.delivery ?? "steer",
      );
    } else {
      accepted = session.dispatch.sendMessage(
        text || fallbackText,
        undefined,
        targetTabId,
        options.delivery,
      );
    }

    if (!accepted) {
      if (options.refocus !== false) refocusComposer();
      return false;
    }

    promptHistory = savePromptToHistory(localStorage, text);
    prompt.text = "";
    resetHistoryNavigation();
    composerEl?.clearEditor();
    onSent?.();

    if (options.refocus !== false) {
      if (sessionId) composerEl?.focus();
      else refocusComposer();
    }
    return true;
  }

  function sendSuggestion(text: string): boolean {
    const { prompt, sessionId, targetTabId, editor: composerEl, refocusComposer } = getOptions();
    const serverId = sessionId ? runHost(session.sessions.byId[sessionId]?.run) : null;
    if (!sessionId || !targetTabId || !serverId) return false;
    if (!text) {
      toasts.info("Write a message to suggest.");
      refocusComposer();
      return false;
    }
    const attachments = prompt.attachments.flatMap((attachment) =>
      attachment.hostPath ? [{ name: attachment.name, mimeType: attachment.mimeType ?? "application/octet-stream", hostPath: attachment.hostPath }] : [],
    );
    const target = { serverId, sessionId, api: session.apiFor(targetTabId), ctx: session.ctxFor(targetTabId) };
    const kept = prompt.attachments.splice(0);
    prompt.text = "";
    composerEl?.clearEditor();
    void suggestionsStore.suggest(target, { text, attachments }).then((sent) => {
      if (sent || prompt.text) return;
      prompt.text = text;
      prompt.attachments.push(...kept);
      composerEl?.setValueAndCursor(text);
    });
    composerEl?.focus();
    return true;
  }

  function sendPermissionFeedback(
    targetTabId: string,
    target: PermissionFeedbackTarget,
    text: string,
    refocus: boolean,
  ): boolean {
    const { prompt, refocusComposer } = getOptions();
    if (feedbackInFlight.has(target.questionId)) return false;
    if (!text || !isTextOnly(prompt)) {
      toasts.info("Feedback on a permission request is text only");
      if (refocus) refocusComposer();
      return false;
    }
    void denyWithFeedback(targetTabId, target, text, refocus);
    return true;
  }

  async function denyWithFeedback(
    targetTabId: string,
    target: PermissionFeedbackTarget,
    text: string,
    refocus: boolean,
  ): Promise<void> {
    feedbackInFlight.add(target.questionId);
    const answered = await session.controls
      .respondPermission(targetTabId, target.questionId, target.denyOptionId, text)
      .finally(() => feedbackInFlight.delete(target.questionId));
    const { prompt, editor: composerEl, onSent, refocusComposer } = getOptions();
    if (answered && prompt.text.trim() === text) {
      promptHistory = savePromptToHistory(localStorage, text);
      prompt.text = "";
      resetHistoryNavigation();
      composerEl?.clearEditor();
      onSent?.();
    }
    if (refocus) refocusComposer();
  }

  function stopRun() {
    const { sessionId, targetTabId } = getOptions();
    if (!targetTabId) return;
    session.controls.interruptTabSession(targetTabId);
    void session
      .apiFor(targetTabId)
      .stopSession(session.ctxFor(targetTabId).session.sessionId);
    requestInputFocus({ tabId: targetTabId });
  }

  function handleSend(
    delivery: PromptDelivery = "steer",
    options: { refocus?: boolean; background?: boolean } = {},
  ): boolean {
    const { isReadOnly, isConnecting, prompt, refocusComposer, pluginCommands, editor: composerEl } = getOptions();
    const inputText = prompt.text;
    const { attachments } = prompt;
    const providerSkills = [...pluginCommands.project, ...pluginCommands.global].filter(command => command.kind === 'skill');
    if (isReadOnly) return false;
    let text = inputText.trim();
    if (!text && !promptHasMoreThanText(prompt)) return false;
    if (isConnecting) return false;
    const uploadBlocker = attachmentUploads.sendBlocker(attachments);
    if (uploadBlocker) {
      toasts.info(uploadBlocker);
      refocusComposer();
      return false;
    }

    if (getOptions().suggestsOnly) {
      if (attachmentUploads.isUploading(attachments)) {
        toasts.info("Wait for the upload to finish.");
        refocusComposer();
        return false;
      }
      return sendSuggestion(text);
    }

    if (/^\/goal(?:\s|$)/.test(text)) {
      void handleGoalCommand(text.slice("/goal".length));
      return false;
    }

    for (const skill of providerSkills) {
      const prefix = skill.name + " /" + skill.name;
      if (text.startsWith(prefix)) {
        text = text.slice(skill.name.length + 1);
        break;
      }
    }

    const solusCommand = solusCommandFromInput(text);
    if (solusCommand) {
      prompt.text = "";
      composerEl?.clearEditor();
      executeCommand(solusCommand.cmd, solusCommand.argument);
      refocusComposer();
      return false;
    }
    if (mcpPrompts?.startFromLine(text)) return false;
    if (opensConnectInstead()) return false;

    return sendPrompt(text, {
      delivery,
      refocus: options.refocus,
      background: options.background,
    });
  }

  function opensConnectInstead(): boolean {
    const { connectsFirst, targetTabId, draftId } = getOptions();
    const sourceId = targetTabId ?? draftId;
    if (!connectsFirst || !sourceId) return false;
    openAgentConnect(sourceId);
    return true;
  }

  function navigateHistory(delta: -1 | 1) {
    const { prompt, editor: composerEl } = getOptions();
    const inputText = prompt.text;
    if (historyIndex === -1) {
      promptHistory = loadPromptHistory(localStorage);
    }
    if (delta === -1) {
      if (historyIndex === -1) {
        savedInput = inputText;
        historyIndex = promptHistory.length - 1;
      } else if (historyIndex > 0) {
        historyIndex--;
      }
    } else {
      if (historyIndex < promptHistory.length - 1) {
        historyIndex++;
      } else {
        historyIndex = -1;
      }
    }
    const next = historyIndex >= 0 ? promptHistory[historyIndex] : savedInput;
    prompt.text = next;
    composerEl?.setValueAndCursor(next);
  }

  function handleKeyDown(e: KeyboardEvent) {
    const { isTouch, run, onDispatchInBackground, editor: composerEl } = getOptions();
    if (
      e.key === "ArrowUp" &&
      !e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      const atStart = composerEl?.isCaretAtStart() ?? false;
      if ((atStart || historyIndex !== -1) && promptHistory.length > 0) {
        e.preventDefault();
        navigateHistory(-1);
        return;
      }
    }

    if (e.key === "ArrowDown" && historyIndex !== -1) {
      e.preventDefault();
      navigateHistory(1);
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const modifier = isMac ? e.metaKey : e.ctrlKey;
      const otherModifier = isMac ? e.ctrlKey : e.metaKey;
      const background =
        modifier && !e.altKey && !otherModifier && !!onDispatchInBackground;
      const delivery: PromptDelivery = e.altKey ? "queue" : "steer";
      if (isTouch) {
        setTimeout(() => handleSend(delivery, { background }), 0);
      } else {
        handleSend(delivery, { background });
      }
    }
  }

  function handleEditorChange(md: string) {
    const { isReadOnly, prompt } = getOptions();
    if (isReadOnly) return;
    prompt.text = md;
    if (historyIndex !== -1) resetHistoryNavigation();
  }

  async function foldPasteIntoAttachment(text: string): Promise<void> {
    const { run, prompt, targetTabId, draftId, editor: composerEl } = getOptions();
    const serverId = runHost(run) ?? LOCAL_SERVER_ID;
    const composerSourceId = targetTabId ?? draftId;
    const ctx = composerSourceId
      ? session.ctxFor(composerSourceId)
      : session.ctxForDirectory(run ? runDirectoryName(run) : session.ctx.session.workingDirectory);
    try {
      const capabilities = await serverConnections.capabilitiesFor(serverId);
      if (capabilities.attachUpload !== true) {
        composerEl?.insertTranscript(text);
        return;
      }
      const [attachment] = await uploadFileObjects(
        session.apiForRun(run),
        ctx,
        serverId,
        [pastedTextFile(text)],
      );
      if (attachment) prompt.attachments.push(attachment);
      else composerEl?.insertTranscript(text);
    } catch (error) {
      composerEl?.insertTranscript(text);
      toasts.error(error instanceof Error ? error.message : "Couldn't attach pasted text");
    }
  }

  async function attachResource(resource: IntegrationResource | IntegrationResourceTemplate) {
    if ("uriTemplate" in resource) {
      const { templateArgumentFields } = await import('@solus/client-core/integration-prompts');
      const fields = templateArgumentFields(resource.uriTemplate);
      if (fields) resourceTemplateForm = { template: resource, fields };
      return;
    }
    readResource(resource);
  }

  function readResource(resource: AttachedIntegrationResource) {
    const { run, prompt, targetTabId, draftId } = getOptions();
    const composerSourceId = targetTabId ?? draftId;
    const ctx = composerSourceId
      ? session.ctxFor(composerSourceId)
      : session.ctxForDirectory(run ? runDirectoryName(run) : session.ctx.session.workingDirectory);
    resourceAttachments.attach({ api: session.apiForRun(run), ctx, serverId: runHost(run) ?? LOCAL_SERVER_ID, resource, attachments: prompt.attachments });
  }

  let resourceTemplateForm = $state<{ template: IntegrationResourceTemplate; fields: ArgumentField[] } | null>(null);

  function submitResourceTemplate(values: ArgumentValue[]) {
    if (!resourceTemplateForm) return;
    const { template } = resourceTemplateForm;
    resourceTemplateForm = null;
    readResource({ ...template, arguments: values.map((entry) => ({ name: entry.name, value: entry.value.trim() })) });
    getOptions().refocusComposer();
  }

  function closeResourceTemplate() {
    resourceTemplateForm = null;
    getOptions().refocusComposer();
  }

  async function handlePaste(e: ClipboardEvent, paste: ComposerPaste) {
    const { isReadOnly, run, prompt, targetTabId, draftId } = getOptions();
    if (isReadOnly) return;
    const clipboard = e.clipboardData;
    if (!clipboard) return;
    const blobs = clipboardMedia(clipboard);
    const refs = parseAttachmentClipboardHtml(clipboard.getData("text/html"));
    if (refs) {
      const runServerId = runHost(run) ?? LOCAL_SERVER_ID;
      const runHostIds = { serverId: runServerId, installationId: serverConnections.diagnosticsFor(runServerId).installationId };
      if (refsMatchHost(refs, runHostIds)) {
        e.preventDefault();
        prompt.attachments.push(...refs.map((ref) => reattachedAttachment(ref, uuid())));
        return;
      }
      if (blobs.length === 0) {
        e.preventDefault();
        toasts.info("Those files are on another host. Attach them from a conversation on this one.");
        return;
      }
    }
    if (blobs.length === 0 && !paste.literal && isLargePaste(paste.text)) {
      e.preventDefault();
      await foldPasteIntoAttachment(paste.text);
      return;
    }
    if (blobs.length === 0) return;
    e.preventDefault();

    const api = session.apiForRun(run);
    const composerSourceId = targetTabId ?? draftId;
    const ctx = composerSourceId
      ? session.ctxFor(composerSourceId)
      : session.ctxForDirectory(run ? runDirectoryName(run) : session.ctx.session.workingDirectory);
    const serverId = runHost(run) ?? LOCAL_SERVER_ID;
    const imageUploads: Promise<void>[] = [];
    for (const blob of blobs) {
      try {
        const kind = attachmentKind({ name: blob.name, mimeType: blob.type });
        if (kind.type === "file") {
          if ((await serverConnections.capabilitiesFor(serverId)).attachUpload !== true) {
            throw new Error(kind.isVideo ? "Update the host to attach videos." : "Update the host to attach files.");
          }
          prompt.attachments.push(...await uploadFileObjects(api, ctx, serverId, [blob]));
          continue;
        }
        const dataUrl = await readFileDataUrl(blob);
        const placeholder = pastedImageAttachment(dataUrl, serverId);
        prompt.attachments.push(placeholder);
        imageUploads.push(finishPastedImage(placeholder, async () => {
          const capabilities = await serverConnections.capabilitiesFor(serverId);
          if (clientShell.supportsLocalAttachments && hostPolicy.isClientMachine(serverId)) {
            return api.pasteImage(dataUrl, ctx);
          }
          return capabilities.attachUpload === true
            ? uploadPastedImage(api, ctx, serverId, dataUrl)
            : placeholder;
        }));
      } catch (error) {
        toasts.error(error instanceof Error ? error.message : "Couldn't attach pasted image");
      }
    }
    await Promise.all(imageUploads);

    async function finishPastedImage(placeholder: Attachment, upload: () => Promise<Attachment | null>) {
      const indexOfPlaceholder = () => prompt.attachments.findIndex((a) => a.id === placeholder.id);
      try {
        const result = await attachmentUploads.hold(placeholder.id, placeholder.size ?? 0, upload);
        if (result.status === 'cancelled') return;
        const index = indexOfPlaceholder();
        if (index < 0) return;
        if (result.attachment) prompt.attachments[index] = { ...result.attachment, id: placeholder.id };
        else prompt.attachments.splice(index, 1);
      } catch (error) {
        const index = indexOfPlaceholder();
        if (index >= 0) prompt.attachments.splice(index, 1);
        toasts.error(error instanceof Error ? error.message : "Couldn't attach pasted image");
      }
    }
  }
  return {
    sendPrompt, handleSend, handleSolusCommand, attachResource, stopRun, handleKeyDown, handleEditorChange, handlePaste,
    get mcpPrompts() {
      return mcpPrompts;
    },
    get resourceTemplateForm() {
      return resourceTemplateForm;
    },
    submitResourceTemplate, closeResourceTemplate,
  };
}
