<script lang="ts">
  import { tick, untrack } from "svelte";
  import { LogOut as SignOutIcon, Pencil as EditIcon, Power as PowerIcon, SlidersHorizontal as ToolsIcon, X as RemoveIcon } from "@lucide/svelte";
  import type { Integration } from "@solus/contracts/integration-types";
  import { IntegrationSignIn } from "@solus/contracts/integrations/integration-sign-in";
  import type { ProjectMcpServer } from "@solus/contracts/shared-projects";
  import { isForAllProjects } from "@solus/client-core/mcp-scope";
  import { getWorkspaceContext } from "../../contexts";
  import { mcpStore } from "../../contexts/mcp";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import IntegrationConnectForm from "../settings/IntegrationConnectForm.svelte";
  import McpServerIcon from "../settings/McpServerIcon.svelte";
  import { switchInPlace } from "../settings/lib/mcp-place-actions";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import ProjectMcpAdd from "./ProjectMcpAdd.svelte";
  import ProjectRow from "./ProjectRow.svelte";
  import ProjectServerEditor from "./ProjectServerEditor.svelte";
  import ProjectSection from "./ProjectSection.svelte";
  import { serverTarget } from "@solus/contracts/integrations/project-server";
  import { allProjectsServerCount, projectServerLines } from "./lib/project-mcp-servers";
  import { ProjectServerForm } from "./lib/project-server-form.svelte";
  import type { ProjectSetupSaves } from "./lib/project-setup-saves.svelte";

  interface Props {
    item: ProjectItem;
    saves: ProjectSetupSaves;
  }
  let { item, saves }: Props = $props();

  const workspace = getWorkspaceContext();
  const servers = $derived(item.setup.mcpServers);
  const projectId = $derived(item.saved?.id ?? null);
  const hostId = $derived(projectsStore.serverIdHere);
  const hostName = $derived(projectsStore.hostNameHere);
  const isHere = $derived(item.roots.some((root) => root.hostId === projectsStore.hostIdHere));
  const hostState = $derived(hostId ? mcpStore.integrations.states.get(hostId) : undefined);
  const integrations = $derived(hostState?.integrations ?? null);
  const isOffline = $derived(!!hostState?.isDisconnected);
  const lines = $derived(
    new Map(
      (hostId && projectId && isHere && hostState && integrations
        ? projectServerLines(servers, integrations, projectId, (integration) => mcpStore.integrations.attentionOf(hostId, integration), isSignedIn, hostName)
        : []
      ).map((line) => [line.name, line]),
    ),
  );
  const note = $derived.by(() => {
    if (!hostId) return "Connect a host to sign in to these servers.";
    if (!isHere) return `Set up the project on ${hostName} to sign in to these servers.`;
    return integrations || hostState?.error ? null : "Reading your servers…";
  });
  const allProjectsCount = $derived(allProjectsServerCount(integrations ?? [], projectId, servers));
  let problem = $state<string | null>(null);
  let editor = $state.raw<ProjectServerForm | null>(null);

  $effect(() => {
    const id = hostId;
    if (id) return untrack(() => mcpStore.integrations.watch(id));
  });

  function isSignedIn(integration: Integration): boolean {
    return hostState?.connections.get(integration.id)?.status === "connected";
  }

  function openServers() {
    workspace.showPage({ name: "settings", params: projectId ? { tab: "mcp", project: projectId } : { tab: "mcp" } }, "click", "settings");
  }

  function add(server: ProjectMcpServer): Promise<string | null> {
    problem = null;
    return saves.addServer(server);
  }

  function edit(server: ProjectMcpServer) {
    problem = null;
    // The menu gives focus back to its row when it closes. The editor takes it after that.
    requestAnimationFrame(() => (editor = new ProjectServerForm($state.snapshot(server), () => servers)));
  }

  async function closeEditor(name: string) {
    editor = null;
    await tick();
    document.querySelector<HTMLElement>(`[data-project-server="${name}"] button`)?.focus();
  }

  async function remove(name: string) {
    problem = await saves.save(({ mcpServers }) => ({ mcpServers: mcpServers.filter((server) => server.name !== name) }));
  }
</script>

{#snippet trailing()}
  <ProjectMcpAdd {item} onAdd={add} />
{/snippet}

<ProjectSection label="MCP servers" trailing={item.canEdit ? trailing : undefined}>
  {#each servers as server (server.name)}
    {@const line = lines.get(server.name)}
    {@const integration = line?.integration ?? null}
    {@const isOff = !!integration && !!projectId && !!integration.offInProjects?.includes(projectId)}
    {@const flow = integration ? hostState?.connectFlows.get(integration.id) : undefined}
    {#snippet icon()}
      <McpServerIcon name={server.name} url={server.kind === "url" ? server.url : ""} serverIcon={integration?.icon} class="size-5 rounded-[0.3125rem] p-0.5 text-[11px] shadow-none" />
    {/snippet}
    {#snippet menu()}
      {#if integration && hostId && projectId}
        <DropdownMenu.Item onSelect={openServers}>
          <ToolsIcon size={16} aria-hidden="true" />
          Choose tools
        </DropdownMenu.Item>
        <DropdownMenu.Item disabled={isOffline} onSelect={() => void switchInPlace(hostId, integration, { place: { projectId }, name: item.name }, isOff)}>
          <PowerIcon size={16} aria-hidden="true" />
          {isOff ? "Turn on for me" : "Turn off for me"}
        </DropdownMenu.Item>
        {#if isSignedIn(integration) && new IntegrationSignIn(integration).needsConnection}
          <DropdownMenu.Item disabled={isOffline} onSelect={() => void mcpStore.integrations.disconnect(hostId, integration.id)}>
            <SignOutIcon size={16} aria-hidden="true" />
            {isForAllProjects(integration) ? "Sign out everywhere" : "Sign out"}
          </DropdownMenu.Item>
        {/if}
        {#if item.canEdit}<DropdownMenu.Separator />{/if}
      {/if}
      {#if item.canEdit}
        <DropdownMenu.Item onSelect={() => edit(server)}>
          <EditIcon size={16} aria-hidden="true" />
          Edit
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => void remove(server.name)}>
          <RemoveIcon size={16} aria-hidden="true" />
          Remove from project
        </DropdownMenu.Item>
      {/if}
    {/snippet}
    {#snippet action()}
      {#if hostId && hostState && integration && line?.action === "approve"}
        <Button
          variant="outline"
          size="sm"
          class="text-workspace-chrome pointer-coarse:min-h-11"
          aria-label="Approve and start {server.name}"
          title={serverTarget(server)}
          disabled={isOffline || line.needsValues || hostState.processes.isStarting(integration.id)}
          onclick={() => void hostState.processes.start(integration.id)}
        >Approve</Button>
      {:else if hostId && integration && line?.action === "sign-in" && !flow}
        <Button
          variant="outline"
          size="sm"
          class="text-workspace-chrome pointer-coarse:min-h-11"
          aria-label="Sign in to {server.name}"
          disabled={isOffline}
          onclick={() => void mcpStore.integrations.connect(hostId, integration.id)}
        >Sign in</Button>
      {/if}
    {/snippet}
    <div class="flex min-w-0 flex-col gap-1.5" data-project-server={server.name}>
      {#if editor?.previous.name === server.name}
        <ProjectServerEditor form={editor} {saves} {icon} hasSavedValues={!!integration && isSignedIn(integration)} onClose={closeEditor} />
      {:else}
        <ProjectRow
          name={server.name}
          note={line?.action ? null : line?.state}
          title={serverTarget(server)}
          {icon}
          menu={integration || item.canEdit ? menu : undefined}
          action={line?.action ? action : undefined}
        />
        {#if hostState && integration && line?.action === "approve" && hostState.processes.errorOf(integration.id)}
          <p class="m-0 text-chrome-dense break-words text-(--solus-status-error)" role="alert">{hostState.processes.errorOf(integration.id)}</p>
        {/if}
        {#if hostId && integration && (line?.needsValues || (line?.action === "sign-in" && flow))}
          <div class="pb-2"><IntegrationConnectForm serverId={hostId} integrationId={integration.id} integrationName={server.name} compact /></div>
        {/if}
      {/if}
    </div>
  {/each}
  {#if note}<p class="m-0 pt-1 text-[length:calc(var(--text-workspace-chrome)-1px)] text-pretty text-muted-foreground" role="status">{note}</p>{/if}
  {#if hostState?.error}<p class="m-0 pt-1 text-[length:calc(var(--text-workspace-chrome)-1px)] text-(--solus-status-error)" role="alert">{hostState.error}</p>{/if}
  {#if allProjectsCount > 0}
    <button
      type="button"
      class="-mx-2 min-h-8 w-fit max-w-full cursor-pointer truncate rounded-lg border-0 bg-transparent px-2 text-left text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground hover:bg-[var(--wash-1)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      title="Your servers for all projects. Open the MCP servers page."
      onclick={openServers}
    >Plus your {allProjectsCount === 1 ? "server" : `${allProjectsCount} servers`} for all projects</button>
  {/if}
  {#if problem}<p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-destructive" role="alert">{problem}</p>{/if}
</ProjectSection>
