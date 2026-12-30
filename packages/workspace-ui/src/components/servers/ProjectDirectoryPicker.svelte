<script lang="ts">
  import { serverConnections } from "@solus/client-core/server-connections";
  import { serversStore } from "../../contexts";
  import DirectoryPicker from "../pickers/DirectoryPicker.svelte";
  import GitSourcePane from "./GitSourcePane.svelte";
  import { unwrapCloneCommand } from "@solus/client-core/clone-url";
  import { classifyCloneInput } from "./lib/clone-url";
  import { openProjectStore as store } from "./open-project.store.svelte";

  interface Props {
    localIdentity?: { name: string; email: string } | null;
  }

  let { localIdentity = null }: Props = $props();

  function openPastedUrl(text: string): boolean {
    if (classifyCloneInput(text).kind !== "clone-url") return false;
    store.showGitUrl(unwrapCloneCommand(text));
    return true;
  }
</script>

{#snippet gitPane()}
  <GitSourcePane {store} {localIdentity} onBack={() => store.back()} backLabel={store.canStepBack ? "Back" : "Cancel"} />
{/snippet}

{#key store.browsePurpose}
  {#if store.serverId}
    <DirectoryPicker
      open={store.isBrowsing}
      serverId={store.serverId}
      api={serverConnections.apiFor(store.serverId)}
      hostLabel={serversStore.executionServers.length > 1 || !store.hostIsLocal ? store.hostName : undefined}
      title={store.browseTitle}
      actionLabel={store.browseAction}
      initialPath={store.browseInitialPath}
      onSelect={(path) => store.chooseBrowsedFolder(path)}
      onClose={() => store.dismiss()}
      onBack={store.canStepBack ? () => store.back() : undefined}
      git={store.browsePurpose === "folder"
        ? { section: store.gitSection, onSection: (section) => store.showGitSection(section), onPaste: openPastedUrl, content: gitPane }
        : undefined}
    />
  {/if}
{/key}
