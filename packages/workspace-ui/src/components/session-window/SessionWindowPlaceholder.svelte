<script lang="ts">
  import { AppWindow as WindowIcon } from "@lucide/svelte";
  import { getWorkspaceContext } from "../../contexts";
  import PageEmpty from "../ui/PageEmpty.svelte";
  import { Button } from "../ui/button";

  let { sessionId }: { sessionId: string } = $props();

  const workspace = getWorkspaceContext();
</script>

<div class="grid min-h-0 flex-1 place-items-center">
  <PageEmpty icon={WindowIcon} tone="muted" title="This session is in its own window">
    {#snippet actions()}
      <Button size="sm" onclick={() => void workspace.returnSessionToMainWindow(sessionId)}>Return to main window</Button>
      <Button size="sm" variant="outline" onclick={() => workspace.sessionWindows.reveal(sessionId)}>Show window</Button>
    {/snippet}
  </PageEmpty>
</div>
