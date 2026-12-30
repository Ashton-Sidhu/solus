<script lang="ts">
  import WorkHeaderActions from "../work/WorkHeaderActions.svelte";
  import ParentPageCrumb from "../ui/list-page/ParentPageCrumb.svelte";
  import SessionNameInput from "../session/SessionNameInput.svelte";
  import type { WorkExportFormat, WorkExportRequest } from "../work/lib/work-export";
  import type { FilePayload } from "../work/lib/work-export";
  import ArtifactView from "./ArtifactView.svelte";
  import ArtifactCommentLayer from "./ArtifactCommentLayer.svelte";
  import { chatBesidePage, setRenderCiteTab } from "./lib/render-citation";
  import * as Select from "../ui/select";
  import { ArrowUp as ArrowUpIcon, Download as DownloadIcon, RotateCw as ReloadIcon, MessageSquare as CommentsIcon, MessageSquarePlus as PinIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { PAGE_PILL_GROUP } from "../../lib/page-chrome";
  import { downloadPayload } from "../work/lib/work-export";
  import { exportFileName } from "../pickers/lib/export-file-name";
  import { ARTIFACT_WIDTH_OPTIONS, artifactWidthFor } from "./lib/artifact-viewport";
  import { openThreadsPrompt } from "../work/lib/work-review";
  import { getClientShellContext, getSurfaceContext, presenceStore, sharesStore } from "../../contexts";
  import { setCommentViewer, workCommentViewer } from "../comments/lib/comment-viewer";
  import { openThreads } from "../comments/lib/thread";
  import { useKeybinding, useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { uuid } from "@solus/contracts/uuid";
  import type { CommentPin } from "@solus/contracts/types";
  import { comboHint } from "../../lib/keybindings/manifest";

  interface Props {
    content: string;
    title: string;
    workId: string;
    onClose: () => void;
    onRename?: (title: string) => void;
    onDelete?: () => void;
    onDuplicate?: () => void | Promise<void>;
    onExport?: (request: WorkExportRequest) => void;
    hostIsRemote?: boolean;
    onOpenWorkspace?: () => void;
  }

  let {
    content,
    title,
    workId,
    onClose,
    onRename,
    onDelete,
    onDuplicate,
    onExport,
    hostIsRemote = false,
    onOpenWorkspace,
  }: Props = $props();

  let renaming = $state(false);
  function startRename() {
    if (!onRename) return;
    renaming = true;
  }

  let copied = $state(false);
  function copyHtml() {
    navigator.clipboard.writeText(content).then(() => {
      copied = true;
      setTimeout(() => (copied = false), 1500);
    });
  }

  const htmlPayload = (): FilePayload | null =>
    content.trim() ? { contents: content, encoding: "utf8" } : null;
  const exportFormats: WorkExportFormat[] = [
    { extension: "html", label: "HTML", mimeType: "text/html", produce: htmlPayload },
  ];

  function saveAsHtml() {
    const payload = htmlPayload();
    if (!payload) return;
    const fileName = exportFileName(title, "html");
    if (onExport && !hostIsRemote) onExport({ fileName, payload });
    else downloadPayload(fileName, "text/html", payload);
  }

  let widthChoice = $state("fit");
  const pinnedWidth = $derived(artifactWidthFor(widthChoice));

  let reloadKey = $state(0);

  const artifact = $derived({ kind: "html" as const, html: content });

  const session = getSurfaceContext();
  setRenderCiteTab(() => chatBesidePage(session.workspace));
  const serverId = $derived(session.worksStore.hostFor(workId));
  const shareResource = $derived({ kind: "work" as const, id: workId });
  setCommentViewer(() => workCommentViewer(session.worksStore.hostFor(workId), { kind: "work", id: workId }));
  const comments = $derived(session.worksStore.annotationComments(workId));
  const openCommentCount = $derived(openThreads(comments).length);
  const callerRole = $derived(serverId ? sharesStore.listFor(serverId, shareResource)?.callerRole : undefined);
  const commentsReadOnly = $derived(callerRole === "viewer");

  let pinArmed = $state(false);
  let draftPin = $state<CommentPin | null>(null);
  let openThreadId = $state<string | null>(null);
  let commentListOpen = $state(false);
  const hasCommentOverlay = $derived(pinArmed || draftPin !== null || openThreadId !== null || commentListOpen);

  $effect(() => {
    const id = workId;
    void session.worksStore.loadAnnotations(id);
    if (serverId) void presenceStore.ensure(serverId);
    return session.worksStore.watchAnnotations(id);
  });

  $effect(() => {
    const threadId = session.worksStore.takePendingThread(workId);
    if (threadId) openThreadId = threadId;
  });

  let threadClockNow = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (threadClockNow = Date.now()), 30_000);
    return () => clearInterval(timer);
  });

  function addPinnedComment(pin: CommentPin, label: string, text: string) {
    const id = uuid();
    void session.worksStore.addAnnotationComment(workId, { id, selectedText: label, comment: text, pin });
    openThreadId = id;
  }

  function dismissCommentOverlay() {
    if (draftPin) draftPin = null;
    else if (openThreadId) openThreadId = null;
    else if (commentListOpen) commentListOpen = false;
    else pinArmed = false;
  }

  useScope("artifact");
  useKeybinding("artifact.comment", () => {
    if (commentsReadOnly) return;
    pinArmed = !pinArmed;
    if (pinArmed) draftPin = null;
  });
  useKeybinding("artifact.dismiss", dismissCommentOverlay, { enabled: () => hasCommentOverlay });

  const shell = getClientShellContext();
  const canSendComments = $derived(
    !!session.workspace && shell.canOpenResource("chat") && (callerRole === undefined || callerRole === "owner" || callerRole === "editor") && openCommentCount > 0,
  );
  let sendingComments = $state(false);
  async function sendCommentsToAgent() {
    const workspace = session.workspace;
    const prompt = openThreadsPrompt(title, workId, comments);
    if (sendingComments || !workspace || !canSendComments || !prompt) return;
    sendingComments = true;
    commentListOpen = false;
    try {
      await workspace.sendMessageToWorkSession(workId, prompt);
    } finally {
      sendingComments = false;
    }
  }
  useKeybinding("artifact.send-comments", () => void sendCommentsToAgent(), { enabled: () => canSendComments });
</script>

<div
  class="flex h-full min-h-0 flex-col bg-(--solus-container-bg)"
  data-testid="artifact-shell"
>
  <div
    class="workspace-titlebar flex h-auto min-h-[var(--solus-chrome-row-h,2.5rem)] shrink-0 items-center gap-1.5 pl-[max(1rem,var(--solus-chrome-lead-inset,0px))] pr-[max(1rem,var(--solus-pane-chrome-inset,0px))] @max-[30rem]/pane:flex-wrap @max-[30rem]/pane:gap-1 @max-[30rem]/pane:pl-2"
  >
    {#if onOpenWorkspace}
      <span class="-ml-[7px] flex shrink-0 items-center @max-[30rem]/pane:ml-0">
        <ParentPageCrumb page="folio" onOpen={onOpenWorkspace} />
      </span>
    {/if}
    {#if renaming}
      <span class="flex h-[1.875rem] w-80 min-w-24 max-w-full flex-1 items-center">
        <SessionNameInput
          value={title}
          variant="row"
          class="text-workspace-chrome font-medium"
          onCommit={(next) => {
            renaming = false;
            onRename?.(next);
          }}
          onCancel={() => (renaming = false)}
        />
      </span>
    {:else}
      <button
        type="button"
        class="min-w-0 flex-1 truncate border-0 bg-transparent text-left text-workspace-chrome font-medium text-(--solus-text-primary)"
        ondblclick={startRename}
        disabled={!onRename}
        title={onRename ? "Double-click to rename" : undefined}
        data-testid="artifact-shell-title"
      >
        {title}
      </button>
    {/if}
    {#if canSendComments}
      <Button
        size="sm"
        class="h-8 shrink-0 gap-1 rounded-full px-2.5 text-workspace-chrome pointer-coarse:tap-area"
        title={`Send the open comments to an agent (${comboHint("artifact.send-comments")})`}
        disabled={sendingComments}
        data-testid="artifact-shell-send-comments"
        onclick={sendCommentsToAgent}
      >
        <ArrowUpIcon size={14} strokeWidth={2} />
        Send {openCommentCount} to agent
      </Button>
    {/if}
    <div class={PAGE_PILL_GROUP} role="group" aria-label="Artifact actions">
    {#if content.trim()}
      <button
        type="button"
        class="artifact-tool"
        title="Save as HTML"
        aria-label="Save as HTML"
        data-testid="artifact-shell-save-html"
        onclick={saveAsHtml}
      >
        <DownloadIcon size={15} strokeWidth={1.5} />
      </button>
    {/if}
    {#if !commentsReadOnly}
      <button
        type="button"
        class="artifact-tool"
        class:is-active={pinArmed}
        title={`Comment on the render (${comboHint("artifact.comment")})`}
        aria-label="Comment on the render"
        aria-pressed={pinArmed}
        data-testid="artifact-shell-pin-comment"
        onclick={() => {
          pinArmed = !pinArmed;
          if (pinArmed) draftPin = null;
        }}
      >
        <PinIcon size={15} strokeWidth={1.5} />
      </button>
    {/if}
    {#if comments.length > 0}
      <button
        type="button"
        class="artifact-tool artifact-tool--labelled"
        class:is-active={commentListOpen}
        title={commentListOpen ? "Hide comments" : "Show comments"}
        aria-label={commentListOpen ? "Hide comments" : "Show comments"}
        aria-pressed={commentListOpen}
        data-testid="artifact-shell-comments"
        onclick={() => (commentListOpen = !commentListOpen)}
      >
        <CommentsIcon size={15} strokeWidth={1.5} />
        <span class="text-workspace-chrome tabular-nums">{openCommentCount}</span>
      </button>
    {/if}
    <Select.Root type="single" value={widthChoice} onValueChange={(next) => (widthChoice = next)}>
      <Select.Trigger
        aria-label="Render width"
        title="Render width"
        size="sm"
        class="artifact-tool artifact-tool--labelled border-0 bg-transparent py-0 text-workspace-chrome focus-visible:border-0 focus-visible:ring-0 dark:bg-transparent [&_svg]:size-2.5"
      >
        {ARTIFACT_WIDTH_OPTIONS.find((option) => option.value === widthChoice)?.label ?? "Fit"}
      </Select.Trigger>
      <Select.Content side="bottom" align="end" sideOffset={5} class="z-[10002] max-h-72 w-52">
        {#each ARTIFACT_WIDTH_OPTIONS as option (option.value)}
          <Select.Item value={option.value} label={option.label} class="text-workspace-chrome" />
        {/each}
      </Select.Content>
    </Select.Root>
    <button
      type="button"
      class="artifact-tool"
      title="Reload the render"
      aria-label="Reload the render"
      data-testid="artifact-shell-reload"
      onclick={() => (reloadKey += 1)}
    >
      <ReloadIcon size={15} strokeWidth={1.5} />
    </button>
    </div>
    <WorkHeaderActions
      onStartRename={onRename ? startRename : undefined}
      {copied}
      copy={copyHtml}
      {workId}
      {title}
      currentContent={content}
      {exportFormats}
      {onExport}
      {hostIsRemote}
      {onDelete}
      {onDuplicate}
    />
  </div>

  <div class="min-h-0 flex-1 overflow-auto p-4" data-testid="artifact-shell-body">
    <div
      class="relative mx-auto flex min-h-full flex-col"
      style:width={pinnedWidth ? `${pinnedWidth}px` : undefined}
    >
      <ArtifactView {artifact} {reloadKey} fillAvailable skipMotion />
      <ArtifactCommentLayer
        {comments}
        readOnly={commentsReadOnly}
        bind:armed={pinArmed}
        bind:draftPin
        bind:openThreadId
        bind:listOpen={commentListOpen}
        now={threadClockNow}
        onSendToAgent={canSendComments ? sendCommentsToAgent : null}
        sending={sendingComments}
        onAdd={addPinnedComment}
        onEdit={(commentId, text) => void session.worksStore.editAnnotationComment(workId, commentId, text)}
        onDelete={(commentId) => void session.worksStore.deleteAnnotationComment(workId, commentId)}
        onReply={(commentId, text) => void session.worksStore.addAnnotationReply(workId, commentId, { id: uuid(), text, createdAt: Date.now() })}
        onResolve={(commentId, resolved) => void session.worksStore.setAnnotationResolved(workId, commentId, resolved)}
        onRead={(commentId) => void session.worksStore.markAnnotationRead(workId, commentId)}
      />
    </div>
  </div>
</div>

<style>
  .workspace-titlebar :global(.artifact-tool) {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border-radius: 9999px;
    border: none;
    background: transparent;
    color: color-mix(in oklch, var(--foreground) 75%, transparent);
    cursor: pointer;
    white-space: nowrap;
    transition:
      background var(--duration-quick) var(--ease-premium),
      color var(--duration-quick) var(--ease-premium);
  }
  .workspace-titlebar :global(.artifact-tool--labelled) {
    width: auto;
    padding: 0 0.625rem;
  }
  .workspace-titlebar :global(.artifact-tool:hover) {
    background: var(--wash-1);
    color: var(--foreground);
  }
  .workspace-titlebar :global(.artifact-tool.is-active) {
    background: var(--solus-accent-soft);
    color: var(--solus-accent);
  }
  .workspace-titlebar :global(.artifact-tool:focus-visible) {
    outline: 0.125rem solid var(--solus-accent-border);
    outline-offset: 0.0625rem;
  }
  @media (max-width: 767px) {
    .workspace-titlebar :global(.artifact-tool) {
      width: 2.5rem;
      height: 2.5rem;
    }
    .workspace-titlebar :global(.artifact-tool--labelled) {
      width: auto;
      padding: 0 0.75rem;
    }
  }
</style>
