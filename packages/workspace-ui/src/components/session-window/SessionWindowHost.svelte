<script lang="ts">
  import { getWorkspaceContext } from "../../contexts";
  import { revealMainWindowForItsSurfaces } from "./lib/reveal-main-window.svelte";
  import SessionWindowMount from "./SessionWindowMount.svelte";

  interface Props {
    opensMainDialog: boolean;
    onAttachFile: (tabId: string, files?: File[]) => void | Promise<void>;
    onScreenshot: ((tabId: string) => void | Promise<void>) | null;
  }
  let { opensMainDialog, onAttachFile, onScreenshot }: Props = $props();

  const workspace = getWorkspaceContext();
  revealMainWindowForItsSurfaces(workspace, () => opensMainDialog);
</script>

{#each workspace.sessionWindows.all as sessionWindow (sessionWindow.name)}
  <SessionWindowMount {sessionWindow} {onAttachFile} {onScreenshot} />
{/each}
