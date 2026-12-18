<script lang="ts">
  import { settingVisible } from "@solus/client-core/settings-search";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { sessionSettings as settingItems } from "./lib/settings-search-data";
  import { PERMISSION_MODES } from "@solus/contracts/types";
  import { defaultModelAgents } from "@solus/contracts/provider-model-settings";
  import SessionChip from "../pickers/SessionChip.svelte";
  import { Button } from "../ui/button";
  import { PERMISSION_MODE_DISPLAY } from "../../lib/permission-modes";
  import { getAgentContext, getSettingsContext, getWorkspaceContext } from "../../contexts";
  import SettingsSelect from "./SettingsSelect.svelte";
  import ProviderModelSettings from "./ProviderModelSettings.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import { managedSetting } from "./policy/managed-setting.svelte";
  import RateLimitSetting from "./RateLimitSetting.svelte";
  import CompletedRetentionSetting from "./CompletedRetentionSetting.svelte";
  import DelegationSettingsSection from "./DelegationSettingsSection.svelte";
  import ArchivedSessions from "./ArchivedSessions.svelte";
  let { searchQuery = "", hosts }: { searchQuery?: string; hosts: { serverId: string; label: string }[] } = $props();
  const theme = getSettingsContext();
  const session = getWorkspaceContext();
  const agents = getAgentContext();
  const providers = $derived(defaultModelAgents(Object.values(agents.metadata).filter((agent) => agent !== null)));
  const selection = $derived({ provider: theme.activeAgent, ...session.config.globalDefaults.modelConfig });
  const permissionModes = PERMISSION_MODES.map((value) => ({ value, label: PERMISSION_MODE_DISPLAY[value].label }));
  const isVisible = (id: string) => settingVisible(searchQuery, settingItems, id);
</script>

<SettingsSection
  {...settingsDefinitions["sessions.section-new-sessions"]}
  visible={["default-model", "default-permission"].some(isVisible)}
>
  <SettingsRow {...settingsDefinitions["sessions.default-model"]} visible={isVisible("default-model")}>
    {#snippet control()}
      <div class="flex min-w-0 items-center justify-end gap-2">
        <SessionChip
          browseAgents
          {selection}
          agents={providers}
          menuSide="bottom"
          ariaLabel="Default model and reasoning"
          returnFocusOnClose
          class="w-full @min-[30rem]/pane:w-56"
          onSelectionChange={(next) => session.config.setDefaultModel(next, next.modelId ? agents.metadata[next.provider]?.modelProfiles?.[next.modelId] : undefined)}
        />
        {#if theme.defaultModels[theme.activeAgent]}
          <Button variant="ghost" size="sm" aria-label="Use built-in default model" onclick={() => session.config.setDefaultModel({ ...selection, modelId: null })}>Reset</Button>
        {/if}
      </div>
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["sessions.default-permission"]}
    managed={managedSetting("defaultPermissionMode")}
    visible={isVisible("default-permission")}
  >
    {#snippet control()}
      <SettingsSelect
        options={permissionModes}
        value={theme.defaultPermissionMode}
        onSelect={(value) => theme.setPersonal("defaultPermissionMode", value)}
        ariaLabel="Default permission mode"
      />
    {/snippet}
  </SettingsRow>
</SettingsSection>

{#if isVisible("default-model")}
  <ProviderModelSettings
    provider={theme.activeAgent}
    modelId={selection.modelId}
    modelProfiles={agents.activeMetadata?.modelProfiles}
    label="Default model options"
    description="These options apply to the selected model on every host."
  />
{/if}

<DelegationSettingsSection {isVisible} />

<SettingsSection
  {...settingsDefinitions["sessions.section-sessions"]}
  visible={["ratelimit", "completed-retention", "archive"].some(isVisible)}
>
  <RateLimitSetting visible={isVisible("ratelimit")} />
  <CompletedRetentionSetting visible={isVisible("completed-retention")} />
  {#if isVisible("archive")}
    <ArchivedSessions {hosts} />
  {/if}
</SettingsSection>
