<script lang="ts">
  import { untrack } from "svelte";
  import type { HostApi } from "@solus/client-core/host-api";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import type { ProjectNaming } from "@solus/contracts/projects";
  import { getProjectConfigStore } from "../../contexts";
  import { applySettingsStore } from "../settings/apply-settings.store.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import { PROJECT_NAMING_OPTIONS } from "./lib/project-naming";

  let { serverId, api, cwd }: { serverId: string; api: HostApi; cwd: string } = $props();

  const PERSONAL = "personal";
  const options: ReadonlyArray<{ value: ProjectNaming | typeof PERSONAL; label: string }> = [
    { value: PERSONAL, label: "Your setting" },
    ...PROJECT_NAMING_OPTIONS.map(({ value, label }) => ({ value, label })),
  ];

  const projectConfig = getProjectConfigStore();
  const config = $derived(projectConfig.configFor(serverId, cwd));
  let saving = $state(false);
  let error = $state("");

  $effect(() => {
    const host = { serverId, api };
    const projectCwd = cwd;
    untrack(() => {
      error = "";
      void projectConfig.load(host, projectCwd).catch(() => {
        error = "Could not load this project's settings.";
      });
    });
  });

  async function save(naming: ProjectNaming | typeof PERSONAL): Promise<void> {
    saving = true;
    error = "";
    const before = $state.snapshot(config);
    try {
      const saved = await projectConfig.save({ serverId, api }, cwd, { codebaseNaming: naming === PERSONAL ? undefined : naming });
      if (before !== undefined) applySettingsStore.record({ hostId: serverId, path: cwd }, { projectConfig: before }, { projectConfig: saved });
    } catch {
      error = "Could not save the project naming of this folder. Try again.";
      await projectConfig.load({ serverId, api }, cwd).catch(() => {});
    } finally {
      saving = false;
    }
  }
</script>

<SettingsRow {...settingsDefinitions["source-control.override-project-names"]}>
  {#snippet control()}
    <SettingsSelect
      {options}
      value={config?.codebaseNaming ?? PERSONAL}
      onSelect={(naming) => void save(naming)}
      ariaLabel="Project names for this folder"
      disabled={config === undefined || saving}
    />
  {/snippet}
</SettingsRow>
{#if error}
  <p class="px-4 pb-3.5 text-xs text-destructive" role="alert">{error}</p>
{/if}
