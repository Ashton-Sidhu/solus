<script lang="ts">
  /** A project of the webhook's host, from the host's own project list
   *  (`projectsStore`), so a path is never typed by hand. A saved folder the
   *  host no longer lists stays a choice. */
  import { untrack } from "svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { projectsStore } from "../../contexts";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import { settingsProjectChoices } from "../settings/lib/settings-scope";

  let {
    serverId,
    value = $bindable(),
    emptyLabel,
    ariaLabel,
    disabled = false,
  }: {
    serverId: string;
    /** A project path on the host; empty for the empty choice. */
    value: string;
    /** The empty choice: "No project" where a project is optional, "Choose a project" where one is needed. */
    emptyLabel: string;
    ariaLabel: string;
    disabled?: boolean;
  } = $props();

  $effect(() => {
    const hostId = serverId;
    untrack(() => void projectsStore.loadProjectsFor(hostId, serverConnections.apiFor(hostId)).catch(() => {}));
  });
  const choices = $derived(settingsProjectChoices(projectsStore.projectsFor(serverId), value || null, emptyLabel));
  const isLoading = $derived(projectsStore.projectsLoadingFor(serverId) && choices.length === 1);
</script>

<SettingsSelect
  options={isLoading ? [{ value: "", label: "Loading projects…" }] : choices}
  {value}
  {ariaLabel}
  disabled={disabled || isLoading}
  onSelect={(next) => (value = next)}
/>
