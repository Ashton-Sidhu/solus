<script lang="ts">
  import { serverConnections } from "@solus/client-core/server-connections";
  import { TriangleAlert } from "@lucide/svelte";
  import { isSessionBusyStatus, type SessionStatus } from "@solus/contracts/types";
  import { getWorkspaceContext, hosts } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { Button } from "../ui/button";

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
  <div class="my-3 flex items-start gap-3 rounded-lg border border-border border-l-3 border-l-warning bg-muted p-3 text-workspace-chrome">
    <TriangleAlert size={16} class="mt-0.5 shrink-0 text-warning" />
    <div class="min-w-0 flex-1">
      <div role="status" class="font-medium">Workspace folder missing</div>
      <div class="mt-0.5 break-all font-mono text-xs text-muted-foreground">{missing}</div>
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
    </div>
  </div>
{/if}
