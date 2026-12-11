<script lang="ts">
  import { Plus as AddIcon } from "@lucide/svelte";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { REVIEW_TEMPLATES } from "@solus/contracts/settings";
  import { getAgentContext, getSettingsContext } from "../../contexts";
  import { lensPickerSelection } from "../review/lib/lens-surface";
  import { Button } from "../ui/button";
  import PromptList from "./prompt-list/PromptList.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import { workerModelFor } from "./lib/worker-models";

  const settings = getSettingsContext();
  const agentContext = getAgentContext();
  const newRunsOn = $derived.by(() => {
    const { provider, modelId, reasoningEffort } = lensPickerSelection(settings, agentContext.metadata);
    return workerModelFor(provider, modelId, reasoningEffort) ?? REVIEW_TEMPLATES[0].runsOn;
  });
  let list = $state<ReturnType<typeof PromptList> | null>(null);
</script>

<SettingsRow {...settingsDefinitions["review.review-saved-reviews"]}>
  {#snippet control()}
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => list?.add()}>
      <AddIcon aria-hidden="true" />
      Add review
    </Button>
  {/snippet}
  {#snippet body()}
    <PromptList
      bind:this={list}
      listKey="settings/saved-reviews"
      noun="review"
      emptyText="You have no saved reviews."
      entries={settings.savedReviews}
      templates={REVIEW_TEMPLATES}
      {newRunsOn}
      namePlaceholder="For example, Accessibility"
      promptPlaceholder="Describe what to check, what to skip, and how to report it."
      onSave={(entries) =>
        settings.setPersonal(
          "savedReviews",
          $state.snapshot(entries).map(({ id, name, prompt, runsOn }) => ({ id, name, prompt, runsOn: runsOn ?? newRunsOn })),
        )}
    />
  {/snippet}
</SettingsRow>
