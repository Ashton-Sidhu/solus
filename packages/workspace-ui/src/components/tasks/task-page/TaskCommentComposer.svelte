<script lang="ts">
  import type { IssueCommentInput } from "@solus/contracts/task-types";
  import { ArrowUp as ArrowUpIcon } from "@lucide/svelte";
  import { CommentPostingBar } from "../../ui/comment-posting-bar";
  import { taskCommentDrafts } from "../../../contexts/tasks/comment-drafts";

  interface Props {
    draftKey: string;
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
    draftKey,
    onSubmit,
    commentAudiences,
    canComment,
    providerName,
    class: className,
    placeholder = "Leave a comment…",
  }: Props = $props();

  let bar: ReturnType<typeof CommentPostingBar>;
  const draft = $derived(taskCommentDrafts.get(draftKey));
  const audience = $derived(draft.audience);
  const posting = $derived(draft.post !== undefined);
  const audienceLabel = $derived(
    audience === "internal" ? "Internal note" : audience === "public" ? "Reply to customer" : "Choose comment audience",
  );

  function chooseAudience(event: Event & { currentTarget: HTMLSelectElement }) {
    const { value: audience } = event.currentTarget;
    if (audience !== "public" && audience !== "internal") return;
    taskCommentDrafts.edit(draftKey, { audience });
    bar.focus();
  }
</script>

<!-- Sticky over the scroll region, with a scrim so rows dissolve into the canvas
     rather than being clipped by a hard edge. The pill matches the pull request
     composer: one row that grows with the text, and the send is the same tinted
     arrow square at every width. Each comment is a provider comment, so the
     send's label and tooltip name where it goes. -->
<CommentPostingBar
  bind:this={bar}
  value={draft.body}
  onValueChange={(body) => taskCommentDrafts.edit(draftKey, { body })}
  onSubmit={(body) => canComment && taskCommentDrafts.post(draftKey, body, commentAudiences, onSubmit)}
  clearValueOnSubmit={false}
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
        value={audience}
        disabled={posting}
        onchange={chooseAudience}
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
