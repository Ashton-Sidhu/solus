<script lang="ts">
  import type { SessionDraft } from "../../contexts/workspace/session-draft.svelte";
  import { REVIEW_TEMPLATES } from "@solus/contracts/settings";
  import { getAgentContext, getSettingsContext, getWorkspaceContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { defaultModelIdFor } from "../pickers/lib/picker-selection";
  import { savedLensFromPrompt } from "../review/lib/lens-surface";
  import { draftModelSelection } from "../session-draft/lib/draft-selection";
  import { workerModelFor } from "../settings/lib/worker-models";
  import { SETTING_NOT_SAVED } from "../settings/lib/unsaved-settings";
  import { Button } from "../ui/button";

  let { draft }: { draft: SessionDraft } = $props();

  const session = getWorkspaceContext();
  const settings = getSettingsContext();
  const agentContext = getAgentContext();
  const selection = draftModelSelection(() => draft, () => session.defaultRunConfig.provider ?? settings.activeAgent);
  const prompt = $derived(draft.prompt.text.trim());
  const isSaved = $derived(settings.savedReviews.some((review) => review.prompt === prompt));

  function save() {
    const modelId = selection.modelId ?? defaultModelIdFor(selection.provider, agentContext.metadata);
    const review = {
      ...savedLensFromPrompt(prompt),
      runsOn: workerModelFor(selection.provider, modelId, selection.reasoningEffort) ?? REVIEW_TEMPLATES[0].runsOn,
    };
    if (!settings.setPersonal("savedReviews", [...$state.snapshot(settings.savedReviews), review])) {
      toasts.error(SETTING_NOT_SAVED);
      return;
    }
    toasts.success(`Saved “${review.name}”`, {
      description: "It shows in the Agent review menu.",
      action: { label: "Edit", onAction: () => session.showSettings("review") },
    });
  }
</script>

{#if prompt}
  <Button
    variant="ghost"
    size="sm"
    class="shrink-0 text-[13px] font-normal text-(--solus-text-secondary) pointer-coarse:min-h-11 @max-[30rem]/composer:hidden"
    disabled={isSaved}
    onpointerdown={(event) => event.preventDefault()}
    onclick={save}
  >
    {isSaved ? "Saved" : "Save review"}
  </Button>
{/if}
