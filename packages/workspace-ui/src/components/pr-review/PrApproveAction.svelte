<script lang="ts">
  import { Check } from "@lucide/svelte";
  import type { PullRequest } from "../../contexts/prs/pull-request.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";

  let { detail, baseSha, hasDraft, finishReview, onSubmitted }: {
    detail: PullRequest;
    baseSha: string;
    hasDraft: boolean;
    finishReview: () => void;
    onSubmitted: () => void;
  } = $props();

  let armedHead = $state<string | null>(null);
  const armed = $derived(armedHead !== null && armedHead === detail.headSha);
  let submitting = $state(false);

  async function activate() {
    if (submitting) return;
    if (hasDraft) {
      finishReview();
      return;
    }
    if (!armed) {
      armedHead = detail.headSha;
      return;
    }
    const commitId = armedHead;
    if (!commitId) return;
    armedHead = null;
    submitting = true;
    try {
      await detail.submitReview({ event: "APPROVE", commitId, baseSha, body: "", comments: [] });
      onSubmitted();
    } catch (error) {
      toasts.error("Couldn't approve the pull request", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      submitting = false;
      requestInputFocus();
    }
  }
</script>

{#if detail.viewerApproval === "approved" && !hasDraft}
  <span role="status" class="flex items-center gap-1 px-2 text-workspace-chrome text-(--solus-art-positive)">
    <Check class="size-4" aria-hidden="true" /> Approved
  </span>
{:else}
  <Button
    type="button"
    variant={armed ? "default" : "ghost"}
    size="xs"
    class="h-7 shrink-0 rounded-full px-2.5 text-workspace-chrome pointer-coarse:tap-area {armed
      ? ''
      : 'font-normal text-foreground hover:bg-[var(--wash-1)]'}"
    disabled={submitting}
    onclick={activate}
    onblur={() => (armedHead = null)}
    onkeydown={(event) => {
      if (armed && event.key === "Escape") {
        event.stopPropagation();
        armedHead = null;
      }
    }}
  >
    {submitting ? "Approving…" : hasDraft ? "Finish review" : armed ? "Confirm approve?" : "Approve"}
  </Button>
{/if}
