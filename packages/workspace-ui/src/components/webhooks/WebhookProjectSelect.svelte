<script lang="ts">
  import { untrack } from "svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { foldersStore } from "../../contexts";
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
    value: string;
    emptyLabel: string;
    ariaLabel: string;
    disabled?: boolean;
  } = $props();

  $effect(() => {
    const hostId = serverId;
    untrack(() => void foldersStore.loadProjectsFor(hostId, serverConnections.apiFor(hostId)).catch(() => {}));
  });
  const choices = $derived(settingsProjectChoices(foldersStore.projectsFor(serverId), value || null, emptyLabel));
  const isLoading = $derived(foldersStore.projectsLoadingFor(serverId) && choices.length === 1);
</script>

<SettingsSelect
  options={isLoading ? [{ value: "", label: "Loading projects…" }] : choices}
  {value}
  {ariaLabel}
  disabled={disabled || isLoading}
  onSelect={(next) => (value = next)}
/>
