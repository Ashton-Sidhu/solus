<script lang="ts">
  import { Plus as AddIcon } from "@lucide/svelte";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { getSettingsContext } from "../../contexts";
  import { LENS_TEMPLATES } from "../review/lib/lens-surface";
  import { Button } from "../ui/button";
  import PromptList from "./prompt-list/PromptList.svelte";
  import SettingsRow from "./SettingsRow.svelte";

  const settings = getSettingsContext();
  let list = $state<ReturnType<typeof PromptList> | null>(null);
</script>

<SettingsRow {...settingsDefinitions["review.review-lenses"]} testId="saved-lenses">
  {#snippet control()}
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => list?.add()}>
      <AddIcon aria-hidden="true" />
      Add lens
    </Button>
  {/snippet}
  {#snippet body()}
    <PromptList
      bind:this={list}
      listKey="settings/saved-lenses"
      noun="lens"
      emptyText="You have no saved lenses."
      entries={settings.savedLenses}
      templates={LENS_TEMPLATES}
      namePlaceholder="For example, Data flow"
      promptPlaceholder="Describe the view you want for every change: what to show, how to lay it out, what to link."
      onSave={(entries) => settings.setPersonal("savedLenses", entries.map(({ id, name, prompt }) => ({ id, name, prompt })))}
    />
  {/snippet}
</SettingsRow>
