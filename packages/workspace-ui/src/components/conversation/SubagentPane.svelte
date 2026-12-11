<script lang="ts">
  import { SubagentHistoryStore, type SubagentHistoryState } from "@solus/client-core/subagent-history-store";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { providerSubagentMessages } from "./lib/subagent-history";
  import { getSessionRecords, getSurfaceContext } from "../../contexts";
  import type { PaneId } from "../../contexts/workspace/routing/location";
  import CopyButton from "../ui/CopyButton.svelte";
  import { underStrip } from "../ui/lib/pane-strip";
  import SubagentTranscript from "./SubagentTranscript.svelte";
  import { findSubagentCall, subagentBrief, subagentConversation, subagentReport } from "./lib/subagent-view";
  import { subagentLiveStep, subagentRow } from "./lib/subagent-group";
  import { subagentLinkStatus } from "./lib/agent-link";
  import AgentStateMark from "./AgentStateMark.svelte";
  import { formatActivityDuration } from "./lib/activity-summary";
  import { subagentTranscriptText } from "./lib/tool-trace";
  import { liveActivityClock } from "../../lib/shared-clock";
  import { runHost, workingPlace, runDirectoryName } from "../../contexts/workspace/run-location";
  import { sessionTreeStore } from "../../contexts/sessions/session-tree.store.svelte";

  interface Props {
    sessionId: string;
    serverId?: string;
    messageId?: string;
    requestedToolId?: string;
    paneId?: PaneId;
  }
  let { sessionId, serverId, messageId, requestedToolId, paneId }: Props = $props();

  const sessions = getSessionRecords();
  const surface = getSurfaceContext();
  const isUnderStrip = underStrip();

  const currentSession = $derived(sessions.byId[sessionId]);
  $effect(() => {
    if (requestedToolId && serverId && !currentSession) return sessionTreeStore.retain(serverId, sessionId);
  });
  const node = $derived(requestedToolId && serverId && !currentSession
    ? sessionTreeStore.viewFor(sessionId, serverId).tree?.nodes[0] : undefined);
  const message = $derived(
    currentSession ? findSubagentCall(currentSession.messages, { toolId: requestedToolId, messageId }) : undefined,
  );

  const running = $derived(message?.toolStatus === "running");
  const hasLiveMessages = $derived(!!message?.subMessages?.length);
  const toolId = $derived(requestedToolId ?? message?.toolId);
  const provider = $derived((requestedToolId ? currentSession?.threadProvider : null) ?? currentSession?.run.provider ?? node?.record.provider);
  const projectPath = $derived(currentSession ? (workingPlace(currentSession.run)?.path ?? runDirectoryName(currentSession.run)) : node?.record.projectPath);
  const history = $derived(
    toolId && provider
      ? new SubagentHistoryStore(requestedToolId && serverId ? serverConnections.apiFor(serverId) : surface.apiForSession(sessionId), { sessionId, toolId, provider, projectPath })
      : null,
  );
  let saved = $state<SubagentHistoryState | null>(null);
  const hasOlder = $derived(!hasLiveMessages && !!saved?.page.before);
  let readError = $state("");
  let hasRead = $state(false);
  async function refresh(source: SubagentHistoryStore) {
    readError = "";
    await source.load();
    readError = source.read().error ?? "";
    hasRead = true;
  }
  async function loadOlder() {
    if (!history) return;
    await history.load(true);
    const { phase, error } = history.read();
    if (phase === "error") throw new Error(error);
  }
  async function loadAllOlder() {
    while (hasOlder) await loadOlder();
  }
  $effect(() => {
    if (!history || hasLiveMessages) return;
    void running;
    const source = history;
    const read = () => {
      saved = source.read();
    };
    const unsubscribe = source.subscribe(read);
    read();
    void refresh(source);
    return unsubscribe;
  });

  let now = $state(Date.now());
  $effect(() => {
    if (!running) return;
    return liveActivityClock.subscribe((value) => { now = value; });
  });

  const row = $derived(
    message
      ? subagentRow(message, now, {
          model: (
            currentSession?.sessionModel ||
            currentSession?.run.modelConfig.modelId ||
            ""
          ).trim(),
          effort: (currentSession?.run.modelConfig.reasoningEffort || "").trim(),
        })
      : null,
  );
  const restored = $derived(saved ? providerSubagentMessages(saved.page.messages) : []);
  const childMessages = $derived(message?.subMessages?.length ? message.subMessages : restored);
  const brief = $derived(message ? subagentBrief(message) : null);
  const report = $derived(message ? subagentReport(message, childMessages) : null);
  const messages = $derived(subagentConversation(brief, childMessages, report));
  const link = $derived(row ? subagentLinkStatus(row) : null);
  const activityLabel = $derived(
    message && running && message.backgroundTaskProgress?.description?.trim() ? subagentLiveStep(message).activity : undefined,
  );
  const copyText = $derived(
    message ? subagentTranscriptText(childMessages) : "",
  );
</script>

<div
  class="flex h-full min-h-0 min-w-0 flex-col bg-(--solus-container-bg) {isUnderStrip()
    ? ''
    : 'border-l border-(--solus-container-border)'}"
>
  <div
    class="workspace-titlebar text-sm flex h-(--solus-chrome-row-h,2.5rem) min-w-0 shrink-0 items-center gap-2.5 mr-[max(0.75rem,var(--solus-pane-chrome-inset,0px))] pl-[max(0.75rem,var(--solus-chrome-lead-inset,0px))]"
  >
    {#if row && link}
      <span class="inline-flex size-4 shrink-0 items-center justify-center">
        {#if link.mark}<AgentStateMark mark={link.mark} label={link.label} />{/if}
      </span>
      <h2 class="m-0 min-w-0 flex-1 truncate leading-tight font-medium">{row.name}</h2>
      <span class="no-drag shrink-0 text-xs tabular-nums text-(--solus-text-tertiary)"
        >{formatActivityDuration(row.elapsedMs)}</span
      >
      <span class="no-drag shrink-0">
        <CopyButton text={copyText} title="Copy transcript" />
      </span>
    {:else if history}
      <h2 class="m-0 min-w-0 flex-1 truncate leading-tight font-medium">Sub-agent</h2>
    {/if}
  </div>

  {#if message || history}
    <SubagentTranscript
      {messages}
      {running}
      {activityLabel}
      {sessionId}
      serverId={serverId ?? runHost(currentSession?.run)}
      {projectPath}
      {paneId}
      callId={requestedToolId ?? messageId ?? sessionId}
      waitingForHistory={!!history && !hasLiveMessages && !hasRead}
      {hasOlder}
      {loadOlder}
      {loadAllOlder}
    >
      {#snippet header()}
        {#if history && !hasLiveMessages}
          {#if !message || running || readError}
            <div class="mb-3 flex min-h-11 items-center text-workspace-chrome text-(--solus-text-tertiary)">
              <button
                type="button"
                class="min-h-11 hover:text-(--solus-text-primary)"
                disabled={saved?.phase === "loading"}
                onclick={() => void refresh(history)}
              >
                {saved?.phase === "loading" ? "Loading activity…" : "Refresh activity"}
              </button>
            </div>
          {/if}
          {#if readError}
            <p role="alert" class="mb-3 text-sm text-(--solus-status-error)">{readError}</p>
          {:else if !message && saved?.phase === "ready" && !messages.length}
            <p class="mb-3 text-sm text-(--solus-text-tertiary)">No sub-agent activity is available.</p>
          {/if}
        {/if}
      {/snippet}
    </SubagentTranscript>
  {:else}
    <div class="px-4 py-6 text-sm text-(--solus-text-tertiary)">
      {requestedToolId && serverId && !currentSession && sessionTreeStore.viewFor(sessionId, serverId).loading
        ? "Loading sub-agent…" : "This sub-agent is no longer available."}
    </div>
  {/if}
</div>
