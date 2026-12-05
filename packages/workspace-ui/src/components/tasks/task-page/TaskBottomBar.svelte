<script lang="ts">
  import type { IssueCommentInput } from "@solus/contracts/task-types";
  import { Plus as PlusIcon } from "@lucide/svelte";
  import TaskCommentComposer from "./TaskCommentComposer.svelte";
  import type { TaskTabId } from "./lib/task-tabs";

  interface Props {
    stacked: boolean;
    tab: TaskTabId;
    draftKey: string;
    providerName: string;
    taskRef: string;
    onComment: (input: IssueCommentInput) => Promise<void>;
    commentAudiences: boolean;
    canComment: boolean;
    onStartSession: (() => void) | null;
    onOpenPicker: (() => void) | null;
  }

  let { stacked, tab, draftKey, providerName, taskRef, onComment, commentAudiences, canComment, onStartSession, onOpenPicker }: Props = $props();

  const tabAction = $derived(stacked && (tab === "linked" || tab === "sessions") ? tab : null);
</script>

<div class="flex items-end gap-2" class:hidden={tabAction !== null}>
  <div class="min-w-0 flex-1">
    <TaskCommentComposer
      {draftKey}
      onSubmit={onComment}
      {commentAudiences}
      {canComment}
      {providerName}
      class={stacked ? "static bottom-auto p-0 [background:none]" : undefined}
      placeholder={stacked ? `Comment on ${taskRef}…` : undefined}
    />
  </div>
  {#if stacked && tab === "overview" && onStartSession}
    <button
      type="button"
      class="mb-1 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(24,20,16,.2)] [-webkit-tap-highlight-color:transparent]"
      onclick={onStartSession}
      aria-label="New session"
    >
      <PlusIcon size={18} />
    </button>
  {/if}
</div>

{#if tabAction === "sessions" && onStartSession}
  <button
    type="button"
    class="flex h-12 w-full cursor-pointer items-center justify-center gap-[7px] rounded-lg border-0 bg-primary font-semibold tracking-[-0.006em] text-primary-foreground active:opacity-90 [-webkit-tap-highlight-color:transparent]"
    onclick={onStartSession}
  >
    <PlusIcon size={16} />
    New session
  </button>
{:else if tabAction === "linked" && onOpenPicker}
  <button
    type="button"
    class="flex h-12 w-full cursor-pointer items-center justify-center gap-[7px] rounded-lg border-0 bg-transparent font-medium text-foreground shadow-[shadow:var(--elev-ring)] active:bg-[var(--wash-2)] [-webkit-tap-highlight-color:transparent]"
    onclick={onOpenPicker}
  >
    <PlusIcon size={15} />
    Link an item
  </button>
{/if}
