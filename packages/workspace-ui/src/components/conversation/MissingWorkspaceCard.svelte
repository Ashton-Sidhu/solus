<script lang="ts">
  import { serverConnections } from "@solus/client-core/server-connections";
  import { isSessionBusyStatus, type SessionStatus } from "@solus/contracts/types";
  import { getWorkspaceContext, hosts } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { Button } from "../ui/button";
  import MarkdownAlert from "../ui/MarkdownAlert.svelte";

  let { sessionId, serverId, cwd, status, visible }: {
    sessionId: string; serverId: string; cwd: string; status: SessionStatus; visible: boolean;
  } = $props();

  const workspace = getWorkspaceContext();
  let missing = $state<string | null>(null);
  let busy = $state(false);
  let checking = $state(false);
  let retry = $state(0);

  $effect(() => {
    void cwd;
    void retry;
    const host = hosts.get(serverId);
    if (!visible || !host.supports("sessionWorkspace") || !canDriveSession(serverId, sessionId, "edit") || isSessionBusyStatus(status)) return;
    const id = sessionId;
    let current = true;
    checking = true;
    void serverConnections.apiFor(serverId).sessionWorkspace({ sessionId: id }).then(
      (state) => {
        if (!current) return;
        missing = state.missing ? state.cwd : null;
        busy = state.busy;
      },
      () => { if (current) missing = null; },
    ).finally(() => { if (current) checking = false; });
    return () => { current = false; };
  });
</script>

{#if missing === cwd}
  {#snippet body()}
    <p role="status" class="m-0">The workspace folder is missing.</p>
    <p class="m-0 mt-0.5 break-all font-mono text-xs text-muted-foreground">{missing}</p>
    <div class="mt-2 flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={busy || checking} onclick={() => {
        workspace.ui.sessionWorkspace = { sessionId, serverId, recovery: true };
      }}>Choose replacement folder</Button>
      <Button size="sm" variant="outline" disabled={busy || checking} onclick={() => {
        workspace.ui.sessionWorkspace = { sessionId, serverId, recovery: true, scratch: true };
      }}>Continue without project</Button>
      <Button size="sm" variant="ghost" disabled={checking} onclick={() => retry++}>
        {checking ? "Checking…" : "Check again"}
      </Button>
    </div>
  {/snippet}
  <div class="my-3 text-workspace-chrome"><MarkdownAlert alertType="warning" content={body} /></div>
{/if}
