<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { Check as CheckIcon } from "@lucide/svelte";
  import type {
    Integration,
    IntegrationIcon,
  } from "@solus/contracts/integration-types";
  import { serverTarget } from "@solus/contracts/integrations/project-server";
  import type { ProjectMcpServer } from "@solus/contracts/shared-projects";
  import {
    isForAllProjects,
    mcpCheckChange,
    mcpPlaceChoices,
  } from "@solus/client-core/mcp-scope";
  import { foldersStore, projectsStore } from "../../contexts";
  import { McpDiscovery, mcpStore } from "../../contexts/mcp";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import { matchesSearch } from "../../lib/search-match";
  import McpServerIcon from "../settings/McpServerIcon.svelte";
  import { McpCatalog } from "../settings/lib/mcp-catalog.svelte";
  import { applyCheckChange, switchInPlace } from "../settings/lib/mcp-place-actions";
  import * as Command from "../ui/command";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import { MenuSearch } from "../ui/menu";
  import {
    addableServer,
    catalogServer,
    foundServer,
    checkedServer,
    isHeld,
    typedServer,
    yourServers,
    type YourServer,
  } from "./lib/project-mcp-offers";

  interface Props {
    serverId: string;
    hostName: string;
    item: ProjectItem;
    onAdd: (server: ProjectMcpServer) => Promise<string | null>;
    onClose: () => void;
    onOpenServers: () => void;
  }
  let { serverId, hostName, item, onAdd, onClose, onOpenServers }: Props =
    $props();

  interface Offer {
    key: string;
    name: string;
    url: string;
    detail: string;
    icon?: string;
    serverIcon?: IntegrationIcon;
    status: string;
    isConnected?: boolean;
    run: (() => void) | null;
  }

  const catalog = new McpCatalog(untrack(() => serverId));
  const discovery = new McpDiscovery(
    untrack(() => serverId),
    null,
  );
  let query = $state("");
  let problem = $state<string | null>(null);
  let isAdding = $state(false);

  const held = $derived(item.setup.mcpServers);
  const projectId = $derived(item.saved?.id ?? null);
  const hostState = $derived(mcpStore.integrations.states.get(serverId));
  const yours = $derived(
    yourServers(hostState?.integrations ?? [], projectId, held, isConnected),
  );
  const yourTargets = $derived(
    [...yours.here, ...yours.elsewhere].flatMap(({ server }) => server ?? []),
  );

  const typed = $derived(typedServer(query));
  const here = $derived(typed ? [] : yours.here.filter(matches).map(yourOffer));
  const elsewhere = $derived(
    typed ? [] : yours.elsewhere.filter(matches).map(yourOffer),
  );
  const typedOffer = $derived<Offer | null>(
    typed && "server" in typed
      ? addOffer("typed", typed.server, typedDetail(typed.server))
      : null,
  );
  const found = $derived(
    typed
      ? []
      : discovery.self.servers.flatMap((each): Offer[] => {
          const server = foundServer(each);
          if (
            !server ||
            isHeld(server, held) ||
            isHeld(server, yourTargets) ||
            !matchesSearch(`${server.name} ${serverTarget(server)}`, query)
          )
            return [];
          return [
            addOffer(`found:${each.foundId}`, server, serverTarget(server)),
          ];
        }),
  );
  const listed = $derived(
    typed
      ? []
      : catalog.entries.map(
          (entry): Offer => ({
            ...addOffer(
              `catalog:${entry.id}`,
              catalogServer(entry),
              entry.description,
            ),
            icon: entry.icon,
          }),
        ),
  );

  onDestroy(() => {
    catalog.dispose();
    discovery.dispose();
  });

  function matches({ integration, detail }: YourServer): boolean {
    return matchesSearch(`${integration.name} ${detail}`, query);
  }

  function addOffer(
    key: string,
    server: ProjectMcpServer,
    detail: string,
  ): Offer {
    const isInProject = isHeld(server, held);
    return {
      key,
      name: server.name,
      url: server.kind === "url" ? server.url : "",
      detail,
      status: isInProject ? "In this project" : "Add",
      run: isInProject ? null : () => void add(server),
    };
  }

  function isConnected(integration: Integration): boolean {
    return !mcpStore.integrations.attentionOf(serverId, integration);
  }

  function yourOffer({
    integration,
    server,
    detail,
    isReusable,
  }: YourServer): Offer {
    const attention = mcpStore.integrations.attentionOf(serverId, integration);
    const isOffline = !!hostState?.isDisconnected;
    const row = {
      key: `yours:${integration.id}`,
      name: integration.name,
      url: integration.kind === "stdio" ? "" : integration.url,
      detail,
      serverIcon: integration.icon,
    };
    if (projectId && integration.offInProjects?.includes(projectId)) {
      const turnOn = () =>
        void switchInPlace(
          serverId,
          integration,
          { place: { projectId }, name: item.name },
          true,
        );
      return { ...row, status: "Turn on", run: isOffline ? null : turnOn };
    }
    if (!server) {
      return attention
        ? { ...row, status: attention, run: onOpenServers }
        : { ...row, status: "Works here", isConnected: true, run: null };
    }
    if (!isReusable || isHeld(server, held))
      return { ...row, ...addOffer(row.key, server, detail) };
    return {
      ...row,
      status: attention ?? "Connected",
      isConnected: !attention,
      run: isOffline ? null : () => void reuse(integration, server),
    };
  }

  function typedDetail(server: ProjectMcpServer): string {
    return server.variables.length > 0
      ? `${serverTarget(server)} · each person enters ${server.variables.join(", ")}`
      : serverTarget(server);
  }

  function search(next: string) {
    query = next;
    problem = null;
    catalog.setQuery(typedServer(next) ? "" : next);
  }

  async function add(server: ProjectMcpServer) {
    const yoursHere = yours.here.flatMap((each) => each.server ?? []);
    const check = addableServer(server, held, yoursHere);
    if ("problem" in check) problem = check.problem;
    else await save(check.server);
  }

  async function reuse(integration: Integration, server: ProjectMcpServer) {
    const check = checkedServer(server, held);
    if ("problem" in check) problem = check.problem;
    else await save(check.server, () => bringHere(integration));
  }

  async function save(
    server: ProjectMcpServer,
    prepare?: () => Promise<boolean>,
  ) {
    if (isAdding) return;
    isAdding = true;
    const isPrepared = !prepare || (await prepare());
    problem = isPrepared ? await onAdd(server) : null;
    isAdding = false;
    if (isPrepared && !problem) onClose();
  }

  async function bringHere(integration: Integration): Promise<boolean> {
    if (
      isForAllProjects(integration) ||
      (projectId && integration.projectId === projectId)
    )
      return true;
    const choices = mcpPlaceChoices(
      integration,
      foldersStore.projectsFor(serverId),
      projectsStore.projects,
    );
    const target = choices.find(
      (choice) => choice.id === (projectId ?? item.folder?.key),
    );
    return (
      !!target &&
      applyCheckChange(
        serverId,
        integration,
        mcpCheckChange(integration, choices, target, true),
      )
    );
  }

  function loadMoreNearEnd(event: Event & { currentTarget: HTMLElement }) {
    const list = event.currentTarget;
    if (!typed && list.scrollHeight - list.scrollTop - list.clientHeight < 160)
      void catalog.loadMore();
  }
</script>

{#snippet offerRow(offer: Offer)}
  <Command.Item
    value={offer.key}
    disabled={!offer.run || isAdding}
    class={["gap-2.5 py-1.5", offer.isConnected && "data-disabled:opacity-100"]}
    onmousedown={(event) => event.preventDefault()}
    onSelect={() => offer.run?.()}
  >
    <McpServerIcon
      name={offer.name}
      url={offer.url}
      icon={offer.icon}
      serverIcon={offer.serverIcon}
      class="size-7 rounded-md p-1 text-[13px]"
    />
    <span class="flex min-w-0 flex-1 flex-col">
      <span class="truncate font-medium text-foreground"
        >{offer.name}</span
      >
      <span
        class="truncate text-chrome-dense text-muted-foreground"
        title={offer.detail}>{offer.detail}</span
      >
    </span>
    <span
      class="flex shrink-0 items-center gap-1 text-chrome-dense text-muted-foreground"
    >
      {#if offer.isConnected}<CheckIcon size={14} aria-hidden="true" />{/if}
      {offer.status}
    </span>
  </Command.Item>
{/snippet}

<div class="flex flex-col rounded-[inherit]" data-testid="project-mcp-picker">
  <Command.Root shouldFilter={false}>
    <MenuSearch
      bind:value={() => query, search}
      placeholder="Search, or paste an address or a command"
    />
    <Command.List
      class="max-h-[22rem] overflow-y-auto p-1.5"
      onscroll={loadMoreNearEnd}
    >
      {#if typed && "problem" in typed}
        <p
          class="m-0 px-2.5 py-2 text-chrome-dense break-words text-muted-foreground"
          role="status"
        >
          {typed.problem}
        </p>
      {:else if typedOffer}
        {@render offerRow(typedOffer)}
      {:else}
        {#if here.length > 0}
          <Command.Group heading="Your servers">
            {#each here as offer (offer.key)}{@render offerRow(offer)}{/each}
          </Command.Group>
        {/if}
        {#if elsewhere.length > 0}
          <Command.Group heading="From your other projects">
            {#each elsewhere as offer (offer.key)}{@render offerRow(
                offer,
              )}{/each}
          </Command.Group>
        {/if}
        {#if found.length > 0}
          <Command.Group heading="Found on {hostName}">
            {#each found as offer (offer.key)}{@render offerRow(offer)}{/each}
          </Command.Group>
        {/if}
        {#if catalog.error}
          <p
            class="m-0 px-2.5 py-2 text-chrome-dense text-muted-foreground"
            role="status"
          >
            {catalog.error}
          </p>
        {:else if listed.length > 0}
          <Command.Group heading={query.trim() ? "Catalog" : "Popular"}>
            {#each listed as offer (offer.key)}{@render offerRow(offer)}{/each}
          </Command.Group>
        {:else if catalog.loading}
          <ContentSkeleton label="Loading servers" />
        {:else if found.length + here.length + elsewhere.length === 0}
          <p
            class="m-0 px-2.5 py-2 text-chrome-dense text-pretty text-muted-foreground"
          >
            Nothing matches. Paste an https:// address, or a command such as npx
            -y @acme/mcp.
          </p>
        {/if}
      {/if}
    </Command.List>
  </Command.Root>
  {#if problem}<p
      class="m-0 px-4 py-2 text-chrome-dense break-words text-destructive"
      role="alert"
    >
      {problem}
    </p>{/if}
  <div
    class="flex justify-end min-w-0 items-center rounded-b-[inherit] border-t border-(--solus-menu-hairline) bg-(--solus-menu-footer-bg) px-1.5 py-1 text-chrome-dense"
  >
    <button
      type="button"
      class="h-7 shrink-0 cursor-pointer rounded-md border-0 bg-transparent px-1.5 font-medium text-(--solus-text-secondary) transition-colors duration-150 hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring pointer-coarse:h-9"
      onclick={onOpenServers}>Your servers</button
    >
  </div>
</div>
