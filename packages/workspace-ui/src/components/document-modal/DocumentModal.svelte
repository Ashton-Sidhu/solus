<script lang="ts">
  import type { Editor } from "@tiptap/core";
  import { ArrowUp as ArrowUpIcon, MessageSquare as CommentIcon } from "@lucide/svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { Button } from "../ui/button";
  import { PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import DocumentShell from "../document-shell/DocumentShell.svelte";
  import { uuid } from "@solus/contracts/uuid";
  import WorkHeaderActions from "../work/WorkHeaderActions.svelte";
  import type { WorkExportFormat, WorkExportRequest } from "../work/lib/work-export";
  import CommentLayer from "../comments/CommentLayer.svelte";
  import { CommentHighlights } from "../comments/lib/comment-highlights";
  import { getClientShellContext, getSurfaceContext, sharesStore } from "../../contexts";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { setMarkdownImageContext } from "../conversation/lib/markdown-image";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { formatInlineComments } from "../../contexts/workspace/session.utils";
  import { openThreads } from "../comments/lib/thread";
  import { setCommentViewer, workCommentViewer } from "../comments/lib/comment-viewer";
  import type { PlanComment, PlanCommentReply } from "@solus/contracts/types";
  import type { PersonMention } from "@solus/contracts/mentions";
  import { createPersonRefExtension } from "../editor/personRefExtension";
  import { personStanding } from "../mentions/lib/mentions";
  import { MentionPicker, organizationMentionSource } from "../mentions/lib/mention-picker.svelte";
  import { getMentionContext } from "../mentions/lib/mention-context";
  import { warmMentionSources } from "../mentions/lib/mention-scope.svelte";
  import { createMentionPickerExtension, tiptapMentionEditor } from "../mentions/lib/tiptap-mention-picker";
  import MentionPickerMenu from "../mentions/MentionPickerMenu.svelte";
  import MentionAccessNotice from "../mentions/MentionAccessNotice.svelte";
  import type { LiveEditorBinding } from "../editor/lib/live-editor";

  interface DocumentModalProps {
    document: { title: string; content: string };
    workId?: string;
    onSave?: (content: string) => Promise<void> | void;
    onDirtyChange?: (dirty: boolean) => void;
    onClose?: () => void;
    minimizeOutline?: boolean;
    onDelete?: () => void;
    onDuplicate?: () => void | Promise<void>;
    onExport?: (request: WorkExportRequest) => void;
    hostIsRemote?: boolean;
    onRename?: (title: string) => void;
    onOpenWorkspace?: () => void;
    live?: LiveEditorBinding | null;
  }

  let { document: doc, workId, onSave, onDirtyChange, onClose, minimizeOutline = false, onDelete, onDuplicate, onExport, hostIsRemote = false, onRename, onOpenWorkspace, live = null }: DocumentModalProps = $props();
  const liveLocked = $derived(!!live && !live.live.canEdit);

  const session = getSurfaceContext();
  const workspace = getClientShellContext().canOpenResource("chat") ? session.workspace : null;
  setMarkdownImageContext({
    cwd: () => undefined,
    serverId: () => workId ? session.worksStore.hostFor(workId) ?? undefined : undefined,
    ctx: () => undefined,
    api: () => {
      const serverId = workId ? session.worksStore.hostFor(workId) : null;
      return serverId ? serverConnections.apiFor(serverId) : undefined;
    },
  });
  setCommentViewer(() => workCommentViewer(workId ? session.worksStore.hostFor(workId) : null, { kind: "work", id: workId ?? "" }));
  const mentionContext = getMentionContext();
  let bodyMentions = $state<PersonMention[]>([]);
  const mentionPicker = new MentionPicker({
    source: organizationMentionSource({
      directory: mentionContext.directory,
      recentUserIds: () => mentionContext.scope()?.recentUserIds ?? [],
      warm: () => warmMentionSources(mentionContext.scope()),
      onMention: (mention) => {
        if (!bodyMentions.some((person) => person.userId === mention.userId)) bodyMentions.push(mention);
      },
    }),
    editor: () => (tiptapEditor && !tiptapEditor.isDestroyed ? tiptapMentionEditor(tiptapEditor) : null),
  });
  const commentExtensions = [
    CommentHighlights,
    createMentionPickerExtension(mentionPicker),
  ];
  const personReferenceView = createPersonRefExtension((userId) => personStanding(userId, mentionContext.directory()));

  const exportFormats: WorkExportFormat[] = [
    {
      extension: "md",
      label: "Markdown",
      mimeType: "text/markdown",
      produce: () => ({
        contents: shell?.getCurrentMarkdown() ?? doc.content,
        encoding: "utf8",
      }),
    },
  ];

  const RAIL_WIDTH = "18.8125rem";

  let shell: DocumentShell | null = $state(null);
  let commentLayer: CommentLayer | null = $state(null);
  let tiptapEditor: Editor | null = $state(null);
  let scrollContainer: HTMLDivElement | null = $state(null);
  let canComment = $state(false);
  let railOpen = $state(true);
  const callerRole = $derived.by(() => {
    if (!workId) return null;
    const serverId = session.worksStore.hostFor(workId);
    return serverId ? sharesStore.listFor(serverId, { kind: "work", id: workId })?.callerRole ?? null : null;
  });
  const readOnly = $derived(callerRole === "viewer" || callerRole === "commenter");
  const readOnlyReason = $derived(callerRole === "commenter" ? "Shared with you to comment and review." : "Shared with you to view.");
  const comments = $derived(workId ? session.worksStore.annotationComments(workId) : []);
  const openThreadCount = $derived(openThreads(comments).length);
  let threadAnchors = $state<{ id: string; pos: number }[]>([]);
  $effect(() => {
    const id = workId;
    if (!id) return;
    void session.worksStore.loadAnnotations(id);
    return session.worksStore.watchAnnotations(id);
  });

  $effect(() => {
    if (!workId || !commentLayer || !tiptapEditor || !scrollContainer) return;
    const threadId = session.worksStore.takePendingThread(workId);
    if (threadId) commentLayer.showThread(threadId);
  });

  function addComment(c: PlanComment) {
    if (!workId) return;
    void session.worksStore.addAnnotationComment(workId, c);
  }
  function editComment(commentId: string, text: string) {
    if (!workId) return;
    void session.worksStore.editAnnotationComment(workId, commentId, text);
  }
  function deleteComment(commentId: string) {
    if (!workId) return;
    void session.worksStore.deleteAnnotationComment(workId, commentId);
  }
  function replyToComment(commentId: string, reply: PlanCommentReply) {
    if (!workId) return;
    void session.worksStore.addAnnotationReply(workId, commentId, reply);
  }
  function resolveComment(commentId: string, resolved: boolean) {
    if (!workId) return;
    void session.worksStore.setAnnotationResolved(workId, commentId, resolved);
  }
  function readComment(commentId: string) {
    if (!workId) return;
    void session.worksStore.markAnnotationRead(workId, commentId);
  }

  async function askSolusAbout(selectedText: string) {
    if (!workId || !workspace) return;
    await workspace.openChatForWork(workId, "new");
    const prompt = workspace.leadingInput;
    if (selectedText && !prompt.text) {
      const quote = selectedText
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
      prompt.text = `${quote}\n\n`;
    }
    requestInputFocus();
  }

  let sending = $state(false);
  async function handleSendComments() {
    if (sending || openThreadCount === 0) return;
    sending = true;
    try {
      await sendCommentsToAgent();
    } finally {
      sending = false;
    }
  }

  async function sendCommentsToAgent() {
    if (!workId || !workspace) return;
    const unresolved = openThreads(comments);
    if (unresolved.length === 0) return;
    const msg = `Please address these comments on "${doc.title}" (work_id: ${workId}):\n${formatInlineComments(unresolved)}`;

    const sent = await workspace.sendMessageToNewWorkSession(workId, msg);
    if (!sent) return;

    await session.worksStore.resolveOpenAnnotationComments(workId);
  }
</script>

<DocumentShell
  bind:this={shell}
  title={doc.title}
  {onOpenWorkspace}
  content={doc.content}
  onRenameTitle={readOnly ? undefined : onRename}
  readOnly={readOnly || liveLocked}
  {live}
  {minimizeOutline}
  editorClass="doc-document-editor"
  rootClass="doc-modal-shell"
  scope="document-modal"
  bindings={{ close: "document-modal.close", save: "document-modal.save", copy: "document-modal.copy", find: "document-modal.find", pinOutline: "document-modal.pin-outline" }}
  extraExtensions={workId ? commentExtensions : []}
  {personReferenceView}
  onSave={(md) => onSave?.(md)}
  {onDirtyChange}
  onClose={() => onClose?.()}
  onCommentSelection={workId ? () => commentLayer?.startComment() : undefined}
  canCommentSelection={canComment && callerRole !== "viewer"}
  {threadAnchors}
  railWidth={workId ? RAIL_WIDTH : "0px"}
  onAskSolus={workId && workspace ? askSolusAbout : undefined}
  bind:tiptapEditor
  bind:scrollContainer
  rootTestId="document-modal"
  scrollAriaLabel="Document"
  placeholder="Start writing…"
>
  {#snippet documentMeta()}
    {#if readOnly}<span class="whitespace-nowrap px-2 text-[length:var(--text-chrome-dense)] text-(--solus-text-tertiary)" title={readOnlyReason}>Read-only</span>{/if}
    {#if workId && comments.length > 0}
      <Button
        variant="ghost"
        size="sm"
        class="{PAGE_PILL_ICON_BTN} h-7 cursor-pointer gap-1.5 px-2.5 text-workspace-chrome font-normal tabular-nums"
        onclick={() => (railOpen = !railOpen)}
        data-testid="toggle-comments"
        title={railOpen ? "Hide comments" : "Show comments"}
        aria-label={`${openThreadCount} open comment${openThreadCount === 1 ? "" : "s"} — ${railOpen ? "hide" : "show"}`}
        aria-pressed={railOpen}
      >
        <CommentIcon strokeWidth={1.5} class="size-4" aria-hidden="true" />
        {openThreadCount}
      </Button>
    {/if}
  {/snippet}

  {#snippet footer()}
    {#if bodyMentions.length > 0}
      <div class="px-6 pb-2"><MentionAccessNotice people={bodyMentions} /></div>
    {/if}
  {/snippet}

  {#snippet documentActions({ copied, copy, startRename })}
    <WorkHeaderActions
      onStartRename={startRename}
      {copied}
      {copy}
      {workId}
      title={doc.title}
      currentContent={doc.content}
      getCurrentContent={() => shell?.getCurrentMarkdown() ?? doc.content}
      {onDelete}
      {onDuplicate}
      {exportFormats}
      {onExport}
      {hostIsRemote}
    />
  {/snippet}

  {#snippet rail({ folded })}
    {#snippet sendBar()}
      <div class="dm-send-bar">
        <span class="dm-send-bar__hint">
          {openThreadCount} open thread{openThreadCount === 1 ? "" : "s"}
        </span>
        <TooltipUI.Root>
          <TooltipUI.Trigger>
            {#snippet child({ props: tooltipProps })}
              <span {...tooltipProps} class="inline-flex">
                <Button
                  size="icon"
                  class="rounded-full"
                  data-testid="send-comments"
                  disabled={sending || openThreadCount === 0}
                  onclick={handleSendComments}
                  aria-label="Send comments to agent"
                >
                  <ArrowUpIcon size={16} weight="bold" />
                </Button>
              </span>
            {/snippet}
          </TooltipUI.Trigger>
          <TooltipUI.Content value={"Send to agent"} />
        </TooltipUI.Root>
      </div>
    {/snippet}
    {#if workId}
      <CommentLayer
        bind:this={commentLayer}
        editor={tiptapEditor}
        railFolded={folded}
        {scrollContainer}
        {comments}
        onAdd={addComment}
        onEdit={editComment}
        onDelete={deleteComment}
        onReply={replyToComment}
        onResolve={resolveComment}
        onRead={readComment}
        startCommentBinding="document-modal.start-comment"
        flushSave={() => shell?.flushSave() ?? Promise.resolve()}
        bind:canComment
        bind:railOpen
        bind:threadAnchors
        footer={workspace && !readOnly ? sendBar : undefined}
      />
    {/if}
  {/snippet}
</DocumentShell>

<MentionPickerMenu picker={mentionPicker} />

<style>

  .dm-send-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-top: 0.5rem;
    padding: 0.625rem 0.125rem 0;
    border-top: 0.0625rem solid color-mix(in srgb, var(--solus-art-border) 55%, transparent);
  }
  .dm-send-bar__hint {
    font-size: var(--text-xs);
    color: var(--solus-text-tertiary);
    font-variant-numeric: tabular-nums;
  }

</style>
