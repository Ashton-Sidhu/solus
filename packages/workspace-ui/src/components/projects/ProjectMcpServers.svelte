<script lang="ts">
  import { untrack } from "svelte";
  import type { ProjectMcpServer } from "@solus/contracts/shared-projects";
  import type { Codebase } from "@solus/contracts/codebases";
  import { mcpStore } from "../../contexts/mcp";
  import { projectListStore } from "../../contexts/project-list";
  import { Button } from "../ui/button";
  import IntegrationConnectForm from "../settings/IntegrationConnectForm.svelte";
  import { projectServerLines } from "./lib/project-mcp-servers";

  interface Props {
    servers: ProjectMcpServer[];
    codebase: Codebase | null;
  }
  let { servers, codebase }: Props = $props();

  const hostId = $derived(projectListStore.hostId);
  const installationIdHere = $derived(projectListStore.installationIdHere);
  const isHere = $derived(!!codebase && codebase.roots.some((root) => root.installationId === installationIdHere));
  const hostState = $derived(hostId ? mcpStore.integrations.states.get(hostId) : undefined);
  const lines = $derived(
    hostId && codebase && hostState?.integrations
      ? projectServerLines(servers, hostState.integrations, codebase.id, (integration) => mcpStore.integrations.attentionOf(hostId, integration), (integration) => hostState.connections.get(integration.id)?.status === "connected", projectListStore.hostNameHere)
      : [],
  );
  const isOffline = $derived(!!hostState?.isDisconnected);

  $effect(() => {
    const id = hostId;
    if (!id || !isHere) return;
    return untrack(() => mcpStore.integrations.watch(id));
  });
</script>

{#if servers.length > 0}
  <div class="flex flex-col gap-1 pt-1">
    {#if !hostId}
      <p class="m-0 text-chrome-dense text-muted-foreground">Connect this computer to sign in to the servers of this project.</p>
    {:else if !isHere}
      <p class="m-0 text-chrome-dense text-muted-foreground">Set up the project on {projectListStore.hostNameHere} to sign in to its servers.</p>
    {:else if hostState?.error}
      <p class="m-0 text-chrome-dense text-(--solus-status-error)" role="alert">{hostState.error}</p>
    {:else if !hostState?.integrations}
      <p class="m-0 text-chrome-dense text-muted-foreground" role="status">Reading your servers…</p>
    {:else}
      {#each lines as line (line.name)}
        {@const integrationId = line.integration?.id ?? null}
        <div class="flex min-w-0 flex-col gap-1.5">
          <div class="flex min-h-8 min-w-0 items-center gap-3">
            <span class="min-w-0 flex-1 truncate text-chrome-dense text-foreground">{line.name}</span>
            <span class="shrink-0 truncate text-chrome-dense text-muted-foreground">{line.state}</span>
            {#if integrationId && line.action === "approve"}
              <Button
                variant="ghost"
                size="sm"
                class="text-workspace-chrome pointer-coarse:min-h-11"
                aria-label="Approve and start {line.name}"
                disabled={isOffline || line.needsValues || hostState.processes.isStarting(integrationId)}
                onclick={() => void hostState.processes.start(integrationId)}>Approve and start</Button
              >
            {:else if integrationId && line.action === "sign-in" && !hostState.connectFlows.has(integrationId)}
              <Button
                variant="ghost"
                size="sm"
                class="text-workspace-chrome pointer-coarse:min-h-11"
                aria-label="Sign in to {line.name}"
                disabled={isOffline}
                onclick={() => void mcpStore.integrations.connect(hostId, integrationId)}>Sign in</Button
              >
            {/if}
          </div>
          {#if integrationId && line.action === "approve" && hostState.processes.errorOf(integrationId)}
            <p class="m-0 text-chrome-dense text-(--solus-status-error)" role="alert">{hostState.processes.errorOf(integrationId)}</p>
          {/if}
          {#if integrationId && (line.needsValues || (line.action === "sign-in" && hostState.connectFlows.has(integrationId)))}
            <IntegrationConnectForm serverId={hostId} {integrationId} integrationName={line.name} compact />
          {/if}
        </div>
      {/each}
    {/if}
  </div>
{/if}
