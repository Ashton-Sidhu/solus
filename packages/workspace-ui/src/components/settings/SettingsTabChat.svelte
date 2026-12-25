<script lang="ts">
  import { RESIZE_IMAGE_ATTACHMENTS_KEY } from "@solus/client-core/image-attachments";
  import { resizeImagesEnabled } from "../input/lib/prepare-image";
  import { settingVisible } from "@solus/client-core/settings-search";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { chatPreferences } from "../../lib/chat-preferences.svelte";
  import { chatInteractions, chatSettings as settingItems } from "./lib/settings-search-data";
  import type { ArtifactChipSize, ResponseStreamingMode } from "@solus/contracts/settings";
  import { getSettingsContext } from "../../contexts";
  import { Switch } from "../ui/switch";
  import SettingsSelect from "./SettingsSelect.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  let { searchQuery = "" }: { searchQuery?: string } = $props();
  let resizeImages = $state(resizeImagesEnabled());
  const theme = getSettingsContext();
  const responseStreamingModes = [
    { value: "buffered", label: "Buffered" },
    { value: "paragraph", label: "Streaming" },
  ] satisfies Array<{ value: ResponseStreamingMode; label: string }>;
  const artifactChipSizes = [
    { value: "small", label: "Small" },
    { value: "medium", label: "Medium" },
    { value: "large", label: "Large" },
  ] satisfies Array<{ value: ArtifactChipSize; label: string }>;
  const isVisible = (id: string) => settingVisible(searchQuery, settingItems, id);
</script>

<svelte:window onstorage={(event) => {
  if (event.key === RESIZE_IMAGE_ATTACHMENTS_KEY || event.key === null) resizeImages = resizeImagesEnabled();
}} />

<SettingsSection {...settingsDefinitions["chat.section-conversation"]} visible={settingItems.some((item) => isVisible(item.id))}>
  <SettingsRow {...settingsDefinitions["chat.resize-images"]} visible={isVisible("resize-images")}>
    {#snippet control()}
      <Switch
        checked={resizeImages}
        onCheckedChange={(next) => {
          localStorage.setItem(RESIZE_IMAGE_ATTACHMENTS_KEY, String(next));
          resizeImages = next;
        }}
        size="default"
        aria-label={settingsDefinitions["chat.resize-images"].label}
      />
    {/snippet}
  </SettingsRow>
  {#each chatInteractions as item (item.id)}
    <SettingsRow label={item.label} description={item.description} visible={isVisible(item.id)}>
      {#snippet control()}
        <Switch
          checked={chatPreferences[item.id].enabled}
          onCheckedChange={chatPreferences[item.id].set}
          aria-label={item.label}
        />
      {/snippet}
    </SettingsRow>
  {/each}
  <SettingsRow
    {...settingsDefinitions["chat.open-at-last-message"]}
    visible={isVisible("open-at-last-message")}
  >
    {#snippet control()}
      <Switch
        checked={theme.openAtLastMessage}
        onCheckedChange={(next) => theme.setPersonal("openAtLastMessage", next)}
        size="default"
        aria-label={settingsDefinitions["chat.open-at-last-message"].label}
      />
    {/snippet}
  </SettingsRow>
  <SettingsRow
    {...settingsDefinitions["chat.response-streaming"]}
    visible={isVisible("response-streaming")}
  >
    {#snippet control()}
      <SettingsSelect
        options={responseStreamingModes}
        value={theme.responseStreamingMode}
        onSelect={(value) => theme.setPersonal("responseStreamingMode", value)}
        ariaLabel="Response streaming"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["chat.turn-diff-summary"]}
    visible={isVisible("turn-diff-summary")}
  >
    {#snippet control()}
      <Switch
        checked={theme.showDiffSummaryAfterTurn}
        onCheckedChange={(next) =>
          theme.setPersonal("showDiffSummaryAfterTurn", next)}
        size="default"
        aria-label="Toggle changed files summaries after turns"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["chat.keep-turn-diff-summary"]}
    visible={isVisible("keep-turn-diff-summary")}
  >
    {#snippet control()}
      <Switch
        checked={theme.keepDiffSummaryOnEarlierTurns}
        disabled={!theme.showDiffSummaryAfterTurn}
        onCheckedChange={(next) =>
          theme.setPersonal("keepDiffSummaryOnEarlierTurns", next)}
        size="default"
        aria-label="Toggle changed files summaries on earlier turns"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["chat.hide-server-background-work"]}
    visible={isVisible("hide-server-background-work")}
  >
    {#snippet control()}
      <Switch
        checked={theme.hideServerBackgroundWork}
        onCheckedChange={(next) => theme.setPersonal("hideServerBackgroundWork", next)}
        size="default"
        aria-label="Hide the background row for servers"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["chat.auto-open-artifacts"]}
    visible={isVisible("auto-open-artifacts")}
  >
    {#snippet control()}
      <Switch
        checked={theme.autoOpenArtifacts}
        onCheckedChange={(next) => theme.setPersonal("autoOpenArtifacts", next)}
        size="default"
        aria-label="Open artifacts automatically"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["chat.artifact-chip-size"]}
    visible={isVisible("artifact-chip-size")}
  >
    {#snippet control()}
      <SettingsSelect
        options={artifactChipSizes}
        value={theme.artifactChipSize}
        onSelect={(value) => theme.setPersonal("artifactChipSize", value)}
        ariaLabel="Artifact chip size"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["chat.show-tool-calls"]}
    visible={isVisible("show-tool-calls")}
  >
    {#snippet control()}
      <Switch
        checked={theme.showToolCalls}
        onCheckedChange={(next) => theme.setPersonal("showToolCalls", next)}
        size="default"
        aria-label="Toggle tool calls in the transcript"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["chat.collapse-composer"]}
    visible={isVisible("collapse-composer")}
  >
    {#snippet control()}
      <Switch
        checked={theme.collapseComposerWhenIdle}
        onCheckedChange={(next) =>
          theme.setPersonal("collapseComposerWhenIdle", next)}
        size="default"
        aria-label="Toggle collapsing the input bar when idle"
      />
    {/snippet}
  </SettingsRow>

</SettingsSection>
