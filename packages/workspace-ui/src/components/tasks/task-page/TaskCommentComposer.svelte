<script lang="ts">
  import type { IssueCommentAudience, IssueCommentInput } from "@solus/contracts/task-types";
  import { ArrowUp as ArrowUpIcon } from "@lucide/svelte";
  import { CommentPostingBar } from "../../ui/comment-posting-bar";

  interface Props {
    onSubmit: (input: IssueCommentInput) => Promise<void>;
    commentAudiences: boolean;
    canComment: boolean;
    /** The provider the comment is posted to, as a person reads it. */
    providerName: string;
    /** Overrides for the bar's own stickiness. The page pins the whole bottom
     *  bar at the stacked rung, so the composer must stop pinning itself. */
    class?: string;
    /** Names the task, the way the spec's pill does: what you are commenting
     *  on is worth stating where the section header is a tab you are not on. */
    placeholder?: string;
  }

  let {
    onSubmit,
    commentAudiences,
    canComment,
    providerName,
    class: className,
    placeholder = "Leave a comment…",
  }: Props = $props();

  let bar: ReturnType<typeof CommentPostingBar>;
  let audience = $state<IssueCommentAudience | "">("");
  const audienceLabel = $derived(
    audience === "internal" ? "Internal note" : audience === "public" ? "Reply to customer" : "Choose comment audience",
  );

  let draft = $state("");
  let posting = $state(false);

  async function send(body: string) {
    if (posting || !canComment || (commentAudiences && !audience)) return;
    posting = true;
    try {
      await onSubmit(commentAudiences && audience ? { body, audience } : body);
      audience = "";
    } finally {
      posting = false;
    }
  }
</script>

<!-- Sticky over the scroll region, with a scrim so rows dissolve into the canvas
     rather than being clipped by a hard edge. The pill matches the pull request
     composer: one row that grows with the text, and the send is the same tinted
     arrow square at every width. Each comment is a provider comment, so the
     send's label and tooltip name where it goes. -->
<CommentPostingBar
  bind:this={bar}
  value={draft}
  onValueChange={(value) => (draft = value)}
  onSubmit={send}
  disabled={posting}
  submitDisabled={!canComment || (commentAudiences && !audience)}
  {placeholder}
  submitLabel={posting ? "Posting…" : !canComment ? "Jira project type unavailable" : commentAudiences ? audienceLabel : `Comment on ${providerName}`}
  submitAriaLabel={posting ? "Posting comment" : commentAudiences ? audienceLabel : `Post comment on ${providerName}`}
  class={className}
>
  {#snippet leading()}
    {#if commentAudiences}
      <select
        aria-label="Comment audience"
        bind:value={audience}
        disabled={posting}
        onchange={() => bar.focus()}
        class="shrink-0 rounded-md bg-transparent px-1 py-1 text-workspace-chrome {audience === 'internal' ? 'text-(--warning)' : 'text-foreground'}"
      >
        <option value="" disabled>Choose audience</option>
        <option value="internal">Internal note</option>
        <option value="public">Reply to customer</option>
      </select>
    {/if}
  {/snippet}
  {#snippet submitContent()}
    <ArrowUpIcon size={13} aria-hidden="true" />
  {/snippet}
</CommentPostingBar>
