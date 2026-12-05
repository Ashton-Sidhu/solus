<script lang="ts">
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { Button } from "../ui/button";
  import CopiedFilesDialog from "../servers/CopiedFilesDialog.svelte";
  import SettingsRow from "./SettingsRow.svelte";

  interface Props {
    serverId: string;
    cwd: string;
  }

  let { serverId, cwd }: Props = $props();

  let open = $state(false);
  let configureButton = $state<HTMLElement | null>(null);
</script>

<SettingsRow
  {...settingsDefinitions["source-control.files-copied-to-other-hosts"]}
>
  {#snippet control()}
    <Button bind:ref={configureButton} variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => (open = true)}>Configure…</Button>
  {/snippet}
</SettingsRow>

<CopiedFilesDialog bind:open {serverId} {cwd} onClose={() => configureButton?.focus()} />
