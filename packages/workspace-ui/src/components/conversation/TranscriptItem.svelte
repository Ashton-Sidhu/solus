<script lang="ts">
  import type { Message } from "@solus/contracts/types";
  import { getWorkspaceContext, getPlanStore, runtime } from "../../contexts";
  import type { TaskLinkContext } from "../tasks/link-control/lib/task-link-control";
  import type { GroupedItem } from "./lib/turns";
  import type { UserBurst } from "./lib/user-burst";
  import ToolGroupItem from "./ToolGroupItem.svelte";
  import ThoughtRow from "./ThoughtRow.svelte";
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import AnsweredQuestion from "./AnsweredQuestion.svelte";
  import SecretReceipt from "./SecretReceipt.svelte";
  import ContinueHostReceipt from "./ContinueHostReceipt.svelte";
  import TranscriptDivider from "./TranscriptDivider.svelte";
  import ActivityDivider from "./ActivityDivider.svelte";
  import MessageHoverRail from "./MessageHoverRail.svelte";
  import UserMessageBubble from "./UserMessageBubble.svelte";
  import PullRequestWatchRow from "./PullRequestWatchRow.svelte";
  import BackgroundCommandRow from "./BackgroundCommandRow.svelte";
  import McpTaskNoticeRow from "./McpTaskNoticeRow.svelte";
  import ResourceWatchNoticeRow from "./ResourceWatchNoticeRow.svelte";
  import { hostNoticeKind } from "@solus/client-core/host-notice";
  import SubagentGroup from "./SubagentGroup.svelte";
  import PlanMessageItem from "../plan/PlanMessageItem.svelte";
  import DocumentStackCard from "../work/DocumentStackCard.svelte";
  import AutomationRefCard from "../automations/AutomationRefCard.svelte";
  import TaskRefCard from "./TaskRefCard.svelte";
  import TurnImageGallery from "./TurnImageGallery.svelte";
  import BrowserRecordingCard from "../browser/BrowserRecordingCard.svelte";
  import BrowserCompletionRow from "./BrowserCompletionRow.svelte";
  import AgentConversationGroup from "./agent-conversation/AgentConversationGroup.svelte";
  import UpdateLine from "./agent-conversation/UpdateLine.svelte";
  import { replyWithoutUpdateMark } from "@solus/contracts/session-exchange";
  import ArtifactView from "../artifact/ArtifactView.svelte";
  import ConversationArtifact from "./ConversationArtifact.svelte";
  import ArtifactGroupCard from "./ArtifactGroupCard.svelte";
  import { getArtifactRevisions, provideArtifactMessage } from "./lib/artifact-revisions-context";
  import { artifactGroupTabs } from "./lib/artifact-group";
  import { getSubagentOwner } from "./lib/subagent-owner";
  import { setReplyFrameMessage, setReplyIsStreaming } from "./lib/reply-frame-layout";
  import { embeddedReplyImages } from "@solus/client-core/reply-images";
  import { setMediaGallery } from "../media/lib/media-gallery";
  import ReviewGuideCard from "../review/ReviewGuideCard.svelte";
  import McpAppCard from "./McpAppCard.svelte";
  import { replyMarkdownRenderers } from "./lib/reply-markdown-renderers";
  import { assistantMarkdownOptions, assistantMarkdownExtensions } from "./lib/assistant-markdown";
  import { noticeText } from "./lib/transient";
  import { compactionDividerText } from "@solus/contracts/context-compaction";
  import { pauseWhenOffscreen } from "./lib/visible-animation";
  import { Minimize2 as Minimize2Icon } from "@lucide/svelte";
  import type { DocumentStackEntry } from "../work/lib/document-stack";
  import { runHost } from "../../contexts/workspace/run-location";
  import { measureMount } from "../../lib/mount-timing";
  import SettledMarkdown from "./SettledMarkdown.svelte";
  import ReplyPullRequestCard from "./ReplyPullRequestCard.svelte";
  import ReplyPullRequestGroup from "./ReplyPullRequestGroup.svelte";
  import type { ReplySegment } from "@solus/client-core/reply-pull-requests";
  import { untrack } from "svelte";
  measureMount("TranscriptItem");

  let { item, skipMotion, burst, replySegments, tabId, linkContext, activeHandoffDivider, activeHandoffTargetModel,
    navigateToSourceSession }: {
    item: GroupedItem; skipMotion: boolean;
    burst?: UserBurst;
    replySegments?: ReplySegment[];
    tabId: string; linkContext: TaskLinkContext;
    activeHandoffDivider?: Message; activeHandoffTargetModel: string | null;
    navigateToSourceSession: (sessionId: string) => Promise<void>;
  } = $props();
  const session = getWorkspaceContext();
  const planStore = getPlanStore();
  const sess = $derived(session.sessionFor(tabId));
  const isSubagentItem = !!getSubagentOwner();
  const isStreamingText = $derived(isSubagentItem ? "message" in item && !!item.message.isStreaming : !!sess?.isStreamingText);
  const rendersSettled = untrack(() => skipMotion || !isStreamingText);
  const artifactRevisions = getArtifactRevisions();
  provideArtifactMessage(() => "message" in item ? item.message.id : undefined);
  setReplyFrameMessage(() => "message" in item ? item.message : undefined);
  setReplyIsStreaming(() => {
    if (!isStreamingText || item.kind !== "assistant") return false;
    if (isSubagentItem) return true;
    const messages = sess?.messages;
    return messages?.[messages.length - 1]?.id === item.message.id;
  });
  const replyText = $derived(item.kind === "assistant" ? item.message.content.slice(item.start, item.end) : "");
  setMediaGallery(() => embeddedReplyImages(replyText));
  function documentStackEntries(messages: Message[]): DocumentStackEntry[] {
    const entries: DocumentStackEntry[] = [];
    for (const message of messages) {
      const ref = message.workRef;
      if (!ref?.workId) continue;
      const work = session.worksStore.get(ref.workId);
      entries.push({
        workId: ref.workId,
        title: work?.title ?? ref.title ?? "Untitled document",
        contentVersion: ref.contentVersion,
        workType: work?.type ?? ref.workType,
        updatedAt: work?.updatedAt,
        streaming: session.worksStore.streaming[ref.workId] ?? false,
      });
    }
    return entries;
  }

</script>

{#snippet artifactRender(message: Message)}
  {#if message.artifact}
    {@const artifact = message.artifact}
    {@const revisions = message.workRef ? artifactRevisions?.().get(`work:${message.workRef.workId}`) : undefined}
    {@const revision = revisions?.find((entry) => entry.messageId === message.id)}
    {#if revisions && revision}
      <ConversationArtifact {revisions} {revision} />
    {:else if revisions && artifact.streaming}
      <ConversationArtifact {revisions} update={artifact} />
    {:else}
      <ArtifactView {artifact} workRef={message.workRef} {linkContext} {tabId} {skipMotion} />
    {/if}
  {/if}
{/snippet}

{#snippet assistantBody(displayContent: string, streaming: boolean)}
  <div
    class="prose prose-transcript-main min-w-0 response-markdown"
    data-slot="assistant-message"
    data-streaming={streaming ? "" : undefined}
  >
    {#if replySegments}
      {#each replySegments as segment, index (index)}
        {#if segment.kind === "text"}
          {@const text = index === 0 && sess?.parentSessionId ? replyWithoutUpdateMark(segment.text) : segment.text}
          <SettledMarkdown
            source={text}
            options={assistantMarkdownOptions}
            renderers={replyMarkdownRenderers}
            extensions={assistantMarkdownExtensions(text)}
            sanitizeUrl={markdownSanitizeUrl}
          />
        {:else if segment.links.length === 1}
          <ReplyPullRequestCard link={segment.links[0]} {tabId} />
        {:else}
          <ReplyPullRequestGroup links={segment.links} {tabId} />
        {/if}
      {/each}
    {:else if !rendersSettled}
      <SvelteMarkdown
        source={displayContent}
        streaming
        options={assistantMarkdownOptions}
        renderers={replyMarkdownRenderers}
        extensions={assistantMarkdownExtensions(displayContent)}
        sanitizeUrl={markdownSanitizeUrl}
      />
    {:else}
      <SettledMarkdown
        source={displayContent}
        options={assistantMarkdownOptions}
        renderers={replyMarkdownRenderers}
        extensions={assistantMarkdownExtensions(displayContent)}
        sanitizeUrl={markdownSanitizeUrl}
      />
    {/if}
  </div>
{/snippet}

{#if item.kind === "mcp-app" && item.message.activity?.kind === "mcp_app"}
  {@const activity = item.message.activity}
  <McpAppCard
    {tabId}
    activityId={activity.id}
    app={activity.app}
    sessionId={activity.subject.id}
    onSend={(text) => session.dispatch.sendMessage(text, undefined, tabId, "queue")}
  />
{:else if item.kind === "user"}
  {@const notice = hostNoticeKind(item.message)}
  {#if notice === "pull-request-watch"}
    <PullRequestWatchRow message={item.message} {skipMotion} />
  {:else if notice === "background-command"}
    <BackgroundCommandRow message={item.message} {skipMotion} />
  {:else if notice === "mcp-task"}
    <McpTaskNoticeRow message={item.message} {skipMotion} />
  {:else if notice === "resource-watch"}
    <ResourceWatchNoticeRow message={item.message} {skipMotion} />
  {:else}
    <UserMessageBubble message={item.message} {burst} {tabId} />
  {/if}
{:else if item.kind === "browser-completion"}
  <BrowserCompletionRow messageId={item.message.id} start={item.start} title={item.title} />
{:else if item.kind === "assistant"}
  {@const displayContent = sess?.parentSessionId ? replyWithoutUpdateMark(replyText) : replyText}
  {#if displayContent.trim()}
    <div
      class="py-0.5 relative cv-rail-host {skipMotion
        ? ''
        : 'animate-msg-in-side'}"
      data-testid="assistant-message"
    >
      {#if !runtime.isTouchDevice}
        <MessageHoverRail
          timestamp={item.message.timestamp}
          text={displayContent}
        />
      {/if}
      <div
        class="cv-msg-body min-w-0"
        data-assistant-text
        data-conversation-message-content
        data-conversation-message-id={item.message.id}
      >
        {@render assistantBody(displayContent, !skipMotion && isStreamingText)}
      </div>
    </div>
  {/if}
{:else if item.kind === "thought"}
  <ThoughtRow message={item.message} {skipMotion} />
{:else if item.kind === "question"}
  <AnsweredQuestion message={item.message} />
{:else if item.kind === "secret-receipt"}
  <SecretReceipt message={item.message} />
{:else if item.kind === "continue-host-answer"}
  <ContinueHostReceipt message={item.message} />
{:else if item.kind === "tool-group"}
  <ToolGroupItem tools={item.messages} steps={item.steps} history={session.toolHistory} {skipMotion} />
{:else if item.kind === "subagent-group"}
  <SubagentGroup messages={item.messages} {tabId} {skipMotion} />
{:else if item.kind === "system"}
  {#if item.message.updateLine}
    <UpdateLine line={item.message.updateLine} messageId={item.message.id} timestamp={item.message.timestamp} {skipMotion} />
  {:else if item.message.relay}
  {:else if item.message.activity}
    <ActivityDivider
      activity={item.message.activity}
      {tabId}
      {skipMotion}
      targetModel={item.message === activeHandoffDivider ? activeHandoffTargetModel : null}
      {navigateToSourceSession}
    />
  {:else if item.message.compaction}
    {@const compaction = compactionDividerText(item.message.compaction)}
    <TranscriptDivider timestamp={item.message.timestamp} testid="context-compaction-message" {skipMotion}>
      {#snippet glyph()}<Minimize2Icon size={12} />{/snippet}
      {#if item.message.compaction.isRunning}
        <span class="activity-shimmer" {@attach pauseWhenOffscreen}>{compaction.label}</span>
      {:else}
        {compaction.label}{#if compaction.detail}{` · ${compaction.detail}`}{/if}
      {/if}
    </TranscriptDivider>
  {:else}
    <TranscriptDivider
      timestamp={item.message.timestamp}
      {skipMotion}
    >
      {noticeText(item.message.content)}
    </TranscriptDivider>
  {/if}
{:else if item.kind === "plan"}
  {@const plan = item.message.planId
    ? planStore.get(item.message.planId)
    : undefined}
  <PlanMessageItem
    ref={{
      kind: "plan",
      id: plan?.id,
      title: plan?.title,
      content: plan?.content,
      timestamp: plan?.timestamp,
      comments: plan?.comments,
      status: plan?.status,
      bookmarked: plan?.bookmarked,
    }}
    linkTarget={plan
      ? { kind: "plan", targetScope: plan.sessionId, targetKey: plan.planToolUseId }
      : undefined}
    {linkContext}
    {skipMotion}
  />
{:else if item.kind === "document"}
  {#if item.messages.length === 1}
    {@const workMessage = item.messages[0]}
    {@const work = session.worksStore.get(
      workMessage.workRef?.workId ?? "",
    )}
    <PlanMessageItem
      ref={{
        kind: "document",
        id: workMessage.workRef?.workId,
        title: work?.title ?? workMessage.workRef?.title,
        contentVersion: workMessage.workRef?.contentVersion,
        content: workMessage.workRef?.workId
          ? session.worksStore.savedWorkToShow(workMessage.workRef.workId)?.content
          : undefined,
        updatedAt: work?.updatedAt,
        workType: work?.type ?? workMessage.workRef?.workType,
        streaming: workMessage.workRef?.workId
          ? session.worksStore.streaming[workMessage.workRef.workId]
          : false,
      }}
      linkTarget={workMessage.workRef?.workId
        ? { kind: "work", targetScope: "", targetKey: workMessage.workRef.workId }
        : undefined}
      {linkContext}
      {skipMotion}
    />
  {:else}
    <DocumentStackCard
      entries={documentStackEntries(item.messages)}
      {linkContext}
      {skipMotion}
    />
  {/if}
{:else if item.kind === "automation" && item.message.automationRef}
  <AutomationRefCard
    ref={item.message.automationRef}
    {linkContext}
    {skipMotion}
  />
{:else if item.kind === "task" && item.message.taskRef}
  <TaskRefCard ref={item.message.taskRef} {skipMotion} />
{:else if item.kind === "browser-snapshot"}
  <TurnImageGallery messages={item.messages} serverId={runHost(sess?.run)} {tabId} />
{:else if item.kind === "browser-recording" && item.message.browserRecording}
  <BrowserRecordingCard
    recording={item.message.browserRecording}
    {tabId}
    serverId={runHost(sess?.run)}
    {skipMotion}
  />
{:else if item.kind === "agent-conversation-group"}
  <AgentConversationGroup
    messages={item.messages}
    {tabId}
    {skipMotion}
  />
{:else if item.kind === "artifact"}
  {@render artifactRender(item.message)}
{:else if item.kind === "artifact-group"}
  {@const works = artifactGroupTabs(item.messages)}
  {#if works.length === 1}
    {@render artifactRender(works[0].message)}
  {:else}
    <ArtifactGroupCard messages={item.messages} />
  {/if}
{:else if item.kind === "review-guide" && item.message.reviewGuideRef}
  <ReviewGuideCard
    ref={item.message.reviewGuideRef}
    {tabId}
    {skipMotion}
  />
{/if}
