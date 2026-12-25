<script lang="ts">
  import McpStartupServers from "./McpStartupServers.svelte";
  import { startupServers } from "../../contexts/mcp/startup.svelte";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { onDestroy, tick, untrack, type Snippet } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import {
    Check,
    CircleAlert,
    FileSearch,
    LayoutGrid,
    LoaderCircle,
    Plus,
    RefreshCw,
    Search,
    TriangleAlert,
    X,
  } from "@lucide/svelte";
  import {
    CATALOG_CATEGORIES,
    type CatalogCategoryId,
    type CatalogEntry,
    type FoundPlace,
    type FoundServer,
    type Integration,
    integrationSlug,
  } from "@solus/contracts/integration-types";
  import type { McpFound } from "../../contexts/mcp";
  import { FOUND_FOOTER_TEXT } from "@solus/contracts/integrations/found-server-labels";
  import { hostPathBaseName } from "@solus/contracts/host-path";
  import { projectScopeOf } from "@solus/contracts/types";
  import { isChat } from "@solus/contracts/chat";
  import {
    projectsStore,
    getSettingsContext,
    getWorkspaceContext,
    hosts,
    foldersStore,
  } from "../../contexts";
  import {
    isReplacedInScope,
    mcpPlaceChoices,
    mcpPlaceOf,
    mcpServersInScope,
    type McpScope,
  } from "@solus/client-core/mcp-scope";
  import { mcpSignInRows } from "@solus/client-core/mcp-sign-in-groups";
  import { serverConnections } from "@solus/client-core/server-connections";
  import {
    canOpenInConfiguredEditor,
    openInConfiguredEditor,
  } from "../../lib/openExternalEditor";
  import { runningServers } from "../../contexts/running-servers/running-servers.store.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsHostUnsupported from "./SettingsHostUnsupported.svelte";
  import McpConnectDialog from "./McpConnectDialog.svelte";
  import McpServerIcon from "./McpServerIcon.svelte";
  import McpBulkList from "./McpBulkList.svelte";
  import { catalogRows, installedRowsForBatch } from "./lib/mcp-bulk";
  import McpServerRow from "./McpServerRow.svelte";
  import McpFoundHostSection from "./McpFoundHostSection.svelte";
  import McpFoundDialog from "./McpFoundDialog.svelte";
  import { McpDiscovery, mcpStore } from "../../contexts/mcp";
  import { mcpPageRequest } from "./lib/mcp-page-request.svelte";
  import { McpCatalog } from "./lib/mcp-catalog.svelte";
  import type { ConnectRequest } from "./lib/mcp-connect.svelte";
  import {
    catalogCountText,
    customUrlProblem,
    IntegrationLabels,
    urlHost,
    type ServerNameBase,
  } from "./lib/integration-labels";
  import {
    isAtlassianRovoAddress,
    isCliIntegration,
  } from "./atlassian-cli/lib/cli-setup-steps";
  import { wordsMatch } from "./lib/settings-search";
  import { toasts } from "../../lib/toasts";
  import solusIcon from "../../../../../resources/icon.iconset/icon_32x32@2x.png";

  interface Props {
    serverId: string;
    hostLabel: string;
    searchQuery?: string;
    scope: McpScope | null;
  }
  let { serverId, hostLabel, searchQuery = "", scope }: Props = $props();

  type McpView = "all" | "installed" | "found" | "startup" | CatalogCategoryId;

  const catalog = new McpCatalog(
    untrack(() => serverId),
    untrack(() => searchQuery),
  );
  const expanded = new SvelteSet<string>();
  let view = $state<McpView>("all");
  let connectRequest = $state<ConnectRequest | null>(null);
  let rootEl = $state<HTMLDivElement | null>(null);
  let searchEl = $state<HTMLInputElement | null>(null);
  let reviewing = $state<{ server: FoundServer; group: McpFound } | null>(null);
  let addError = $state("");
  const workspace = getWorkspaceContext();
  const sessionScope = $derived(
    workspace.serverIdForContextOrNull(workspace.ctx) === serverId
      ? projectScopeOf(workspace.ctx.session)
      : null,
  );
  const scopeProjects = untrack(() =>
    scope?.kind === "project"
      ? scope.members
      : scope
        ? [{ path: scope.path, name: scope.name }]
        : sessionScope && !isChat(sessionScope)
          ? [
              {
                path: sessionScope,
                name: hostPathBaseName(sessionScope) || sessionScope,
              },
            ]
          : [],
  );
  const discovery = new McpDiscovery(
    untrack(() => serverId),
    scopeProjects[0]?.path ?? null,
    scopeProjects.slice(1),
  );
  const found = discovery.self;
  const settings = getSettingsContext();
  const mayChangeFiles = $derived(
    hosts.get(serverId)?.me.may("host.admin") ?? false,
  );
  const canOpenFiles = $derived(
    canOpenInConfiguredEditor(serverId, settings.defaultEditor),
  );

  const hostState = $derived(mcpStore.integrations.states.get(serverId));
  const hostServers = $derived(runningServers.forHost(serverId));
  const allInstalled = $derived(hostState?.integrations ?? []);
  const hostProjects = $derived(foldersStore.projectsFor(serverId));
  const installed = $derived(mcpServersInScope(allInstalled, scope));
  const installedByUrl = $derived(
    new Map(installed.map((integration) => [integration.url, integration])),
  );
  const cliServer = $derived(installed.find(isCliIntegration));
  const visibleInstalled = $derived(
    installed.filter(
      (integration) =>
        !catalog.query.trim() ||
        wordsMatch(catalog.query, [
          integration.name,
          integration.slug,
          urlHost(integration.url),
          integration.launch?.command ?? "",
        ]),
    ),
  );
  const isOffline = $derived(!!hostState?.isDisconnected);
  const installedRows = $derived(
    mcpSignInRows(
      visibleInstalled,
      hostState?.connectionsStatus === "loaded" && !isOffline
        ? hostState.connections
        : undefined,
    ),
  );
  const typedUrl = $derived(
    /^https?:\/\//i.test(catalog.query.trim()) ? catalog.query.trim() : "",
  );
  const typedUrlProblem = $derived(
    typedUrl ? customUrlProblem(typedUrl) : null,
  );
  const viewCategory = $derived(
    CATALOG_CATEGORIES.find((category) => category.id === view) ?? null,
  );

  $effect(() => {
    const hostId = serverId;
    return untrack(() => mcpStore.integrations.watch(hostId));
  });
  $effect(() => {
    if (mcpPageRequest.isAddServerAsked && hostState?.integrations)
      untrack(() => {
        const ask = mcpPageRequest.takeAddServer();
        if (ask) addServer(ask.source);
      });
  });
  $effect(() => {
    const query = searchQuery;
    untrack(() => catalog.setQuery(query));
  });
  $effect(() => {
    if (!isOffline)
      untrack(() => {
        if (catalog.error) void catalog.load();
      });
  });
  $effect(() => {
    void hostServers.servers;
    untrack(() => {
      if (!found.loading) void discovery.discover();
    });
  });
  $effect(() => {
    const requested = mcpPageRequest.view;
    if (!requested) return;
    untrack(() => {
      mcpPageRequest.view = null;
      showView(requested);
    });
  });
  onDestroy(() => {
    catalog.dispose();
    discovery.dispose();
  });

  function showView(next: McpView) {
    view = next;
    if (next === "found" || next === "startup") return;
    if (next !== "installed") catalog.setCategory(next === "all" ? null : next);
  }

  function addServer(source = "") {
    connectRequest = withScope(
      source
        ? { name: "", url: "", addsServer: true, source }
        : { name: "", url: "", addsServer: true },
    );
  }

  function withScope(request: ConnectRequest): ConnectRequest {
    return scope
      ? { ...request, place: { place: mcpPlaceOf(scope), name: scope.name } }
      : request;
  }

  async function confirmFound(useFileValues: boolean) {
    if (!reviewing) return;
    const { server, group } = reviewing;
    addError = "";
    const result = await group.add(server, useFileValues);
    if (result.kind === "failed") {
      addError = result.message;
      return;
    }
    reviewing = null;
    if (result.kind === "found-changed") {
      toasts.error(
        `${server.name} changed in its file. Read it again before you add it.`,
      );
      return;
    }
    if (group.hostId) {
      toasts.success(
        result.needsValues
          ? `${server.name} added on ${group.host.label}. Enter its values on that host's Data connectors page to start it.`
          : `${server.name} added on ${group.host.label}`,
      );
      return;
    }
    if (result.needsValues) {
      toasts.success(`${server.name} added. Enter its values to start it.`);
      showView("installed");
      expanded.add(result.integration.id);
      await mcpStore.integrations.connect(serverId, result.integration.id);
      await revealRow(result.integration, false);
      return;
    }
    toasts.success(
      server.transport?.kind === "stdio"
        ? `${server.name} added. Start it from Installed.`
        : `${server.name} added`,
    );
  }

  function openConfigFile(place: FoundPlace) {
    const api = serverConnections.apiFor(serverId);
    const folder =
      place.filePath.slice(0, -hostPathBaseName(place.filePath).length - 1) ||
      place.filePath;
    const opened = openInConfiguredEditor(
      workspace.ctxForEnvironment(folder, null),
      {
        api,
        serverId,
        filePaths: [place.filePath],
        cwd: folder,
        editorId: settings.defaultEditor,
        fallbackTerminalId: settings.fallbackTerminal,
      },
    );
    if (!opened) toasts.error(`${place.path} could not be opened here.`);
  }

  async function foundDialogClosed() {
    reviewing = null;
    addError = "";
    await tick();
    searchEl?.focus();
  }

  function toggle(integrationId: string) {
    if (expanded.has(integrationId)) expanded.delete(integrationId);
    else expanded.add(integrationId);
  }

  function isReady(integration: Integration): boolean {
    return new IntegrationLabels(integration).canListTools(
      hostState?.connections.get(integration.id) ?? null,
    );
  }

  async function connectClosed(integrationId: string | null) {
    connectRequest = null;
    const integration = integrationId
      ? installed.find((item) => item.id === integrationId)
      : null;
    if (integration) {
      toasts.success(`${integration.name} connected`);
      await revealRow(integration);
      return;
    }
    await tick();
    searchEl?.focus();
  }

  async function revealRow(integration: Integration, takesFocus = true) {
    await tick();
    const row = rootEl?.querySelector<HTMLElement>(
      `[data-integration-id="${CSS.escape(integration.id)}"]`,
    );
    row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    if (takesFocus)
      row?.querySelector<HTMLElement>("button[aria-expanded]")?.focus({ preventScroll: true });
  }

  function loadWhenNear(node: HTMLElement) {
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting))
          void catalog.loadMore();
      },
      { rootMargin: "0px 0px 400px 0px" },
    );
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }

  async function removed(integration: Integration) {
    expanded.delete(integration.id);
    toasts.success(`${integration.name} removed`);
    await tick();
    searchEl?.focus();
  }

  function nameBaseFor(name: string, url: string): ServerNameBase {
    return { name, slug: allInstalled.find((each) => each.url === url)?.slug ?? integrationSlug(name) };
  }

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key === "Enter" && typedUrl && !typedUrlProblem) {
      event.preventDefault();
      const installedId = installedByUrl.get(typedUrl)?.id;
      connectRequest = withScope(
        installedId
          ? {
              name: urlHost(typedUrl),
              url: typedUrl,
              integrationId: installedId,
            }
          : {
              name: urlHost(typedUrl),
              url: typedUrl,
              nameBase: nameBaseFor(urlHost(typedUrl), typedUrl),
            },
      );
    } else if (event.key === "Escape" && catalog.query) {
      event.preventDefault();
      event.stopPropagation();
      catalog.setQuery("");
    }
  }
</script>

{#snippet statusLine(text: string)}
  <p role="status" class="flex items-center justify-center gap-2 p-6 text-workspace-chrome text-muted-foreground">
    <LoaderCircle size={14} class="animate-spin motion-reduce:animate-none" />{text}
  </p>
{/snippet}

{#snippet viewButton(target: McpView, label: string, layout: "rail" | "chip")}
  {@const isCurrent = view === target}
  <button
    type="button"
    class="flex shrink-0 items-center overflow-hidden text-left text-workspace-chrome outline-none focus-visible:ring-2 focus-visible:ring-ring {layout ===
    'rail'
      ? `min-h-8 w-full gap-2 rounded-lg px-2.5 pointer-coarse:min-h-11 ${isCurrent ? 'bg-muted text-foreground' : 'text-(--solus-text-secondary) hover:bg-muted/60 hover:text-foreground'}`
      : `h-6.5 gap-1.5 rounded-full px-2.5 transition-colors [-webkit-tap-highlight-color:transparent] pointer-coarse:h-8 ${
          isCurrent
            ? 'bg-background font-medium text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)]'
            : 'bg-transparent text-muted-foreground hover:bg-[var(--wash-1)] hover:text-foreground active:bg-[var(--wash-1)]'
        }`}"
    aria-current={isCurrent ? "page" : undefined}
    onclick={() => showView(target)}
  >
    {#if layout === "rail" && target === "all"}<LayoutGrid
        size={16}
        class="shrink-0"
      />{/if}
    {#if layout === "rail" && target === "installed"}<Check
        size={16}
        class="shrink-0"
      />{/if}
    {#if layout === "rail" && target === "found"}<FileSearch
        size={16}
        class="shrink-0"
      />{/if}
    {#if layout === "rail" && target === "startup"}<CircleAlert
        size={16}
        class="shrink-0"
      />{/if}
    <span class="truncate">{label}</span>
    {#if target === "installed" && installed.length > 0}
      <span
        class="shrink-0 text-chrome-dense tabular-nums text-muted-foreground {layout ===
        'rail'
          ? 'ml-auto pl-1'
          : 'opacity-60'}">{installed.length}</span
      >
    {/if}
    {#if target === "startup" && startupServers.countFor(serverId) > 0}
      <span
        class="shrink-0 text-chrome-dense tabular-nums text-muted-foreground {layout ===
        'rail'
          ? 'ml-auto pl-1'
          : 'opacity-60'}">{startupServers.countFor(serverId)}</span
      >
    {/if}
  </button>
{/snippet}

{#snippet entryAction(
  name: string,
  url: string,
  icon: string | undefined,
  authHelp: string | undefined,
)}
  {@const integration = installedByUrl.get(url)}
  {@const hasConnectionMethods = isAtlassianRovoAddress(url)}
  {#if integration && isReady(integration)}
    <div class="flex shrink-0 items-center gap-1">
      <span
        class="flex h-7 items-center px-1.5 pointer-coarse:min-h-11"
        title="Connected"
        ><Check
          size={16}
          strokeWidth={2.5}
          class="text-(--solus-status-complete)"
          aria-hidden="true"
        /><span class="sr-only">Connected</span></span
      >
      <Button
        variant="outline"
        size="sm"
        class="border-border/70 text-workspace-chrome shadow-xs pointer-coarse:min-h-11"
        disabled={isOffline}
        onclick={() => {
          connectRequest = withScope({
            name,
            url,
            icon,
            authHelp,
            nameBase: nameBaseFor(name, url),
          });
        }}
        aria-label="Add {name} again, for another account">Add</Button
      >
    </div>
  {:else if hasConnectionMethods && cliServer && isReady(cliServer)}
    <span
      class="flex h-7 shrink-0 items-center px-2.5 pointer-coarse:min-h-11"
      title="Connected"
      ><Check
        size={16}
        strokeWidth={2.5}
        class="text-(--solus-status-complete)"
        aria-hidden="true"
      /><span class="sr-only">Connected</span></span
    >
  {:else}
    <Button
      variant="outline"
      size="sm"
      class="shrink-0 border-border/70 text-workspace-chrome shadow-xs pointer-coarse:min-h-11"
      disabled={isOffline}
      onclick={() => {
        connectRequest = withScope(
          integration
            ? {
                name: integration.name,
                url,
                icon,
                integrationId: integration.id,
                authHelp,
                asksConnectionMethod: hasConnectionMethods || undefined,
              }
            : {
                name,
                url,
                icon,
                authHelp,
                asksConnectionMethod: hasConnectionMethods || undefined,
                nameBase: hasConnectionMethods
                  ? undefined
                  : nameBaseFor(name, url),
              },
        );
      }}
      aria-label="Connect {name}">Connect</Button
    >
  {/if}
{/snippet}

{#snippet catalogRow(entry: CatalogEntry, pick: Snippet<[string]>)}
  <li
    class="flex min-w-0 items-center gap-3.5 py-3"
    data-testid="mcp-catalog-entry"
  >
    {@render pick(entry.id)}
    <McpServerIcon name={entry.name} url={entry.url} icon={entry.icon} />
    <div class="min-w-0 flex-1 pr-6">
      <p
        class="flex min-w-0 items-center gap-1.5 text-workspace-chrome leading-5 font-medium text-foreground"
        title={entry.name}
      >
        <span class="truncate">{entry.name}</span>
        {#if entry.source === "solus"}
          <img
            src={solusIcon}
            alt="Solus"
            title="Listed by Solus"
            class="size-[19px] shrink-0 object-contain"
          />
        {/if}
      </p>
      <p
        class="truncate text-chrome-dense leading-5 text-muted-foreground"
        title={entry.description}
      >
        {entry.description || entry.domain || urlHost(entry.url)}
      </p>
    </div>
    {@render entryAction(entry.name, entry.url, entry.icon, entry.authHelp)}
  </li>
{/snippet}

{#snippet placeholderRows(count: number)}
  {#each { length: count } as _, index (index)}
    <li class="flex items-center gap-3.5 py-3" aria-hidden="true">
      <span class="size-8 shrink-0 rounded-lg bg-muted"></span>
      <div class="flex flex-1 flex-col gap-1.5">
        <span class="h-3.5 w-2/5 rounded bg-muted"></span>
        <span class="h-3 w-3/4 rounded bg-muted"></span>
      </div>
      <span class="h-8 w-20 shrink-0 rounded-lg bg-muted"></span>
    </li>
  {/each}
{/snippet}

{#snippet installedSection()}
  <section
    class="flex flex-col gap-1"
    aria-labelledby="mcp-installed-label-{serverId}"
  >
    <div class="flex min-h-7 items-center justify-between gap-4">
      <h2
        id="mcp-installed-label-{serverId}"
        class="flex items-baseline gap-2 text-chrome-dense font-medium text-muted-foreground"
      >
        {settingsDefinitions["mcp.section-installed"].label}
        {#if installed.length > 0}<span class="font-normal tabular-nums"
            >{installed.length}</span
          >{/if}
      </h2>
      <Button
        variant="outline"
        size="sm"
        class="shrink-0 border-border/70 text-workspace-chrome shadow-xs pointer-coarse:min-h-11"
        disabled={isOffline}
        onclick={() => addServer()}><Plus size={14} />Add server</Button
      >
    </div>
    {#if hostState?.error}
      <div
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
      >
        <p
          role="alert"
          class="text-workspace-chrome text-(--solus-status-error)"
        >
          {hostState.error}
        </p>
        <Button
          variant="outline"
          size="sm"
          class="text-workspace-chrome pointer-coarse:min-h-11"
          onclick={() => mcpStore.integrations.load(serverId)}
          disabled={hostState.loading}>Retry</Button
        >
      </div>
    {:else if visibleInstalled.length === 0}
      <p
        class="rounded-xl border border-dashed border-border p-6 text-center text-workspace-chrome text-muted-foreground"
      >
        {installed.length > 0
          ? `No installed server matches “${catalog.query.trim()}”.`
          : scope
            ? `No MCP server can join ${scope.name}. Connect one from the catalog, or add a server for ${scope.name} only.`
            : "No MCP servers yet. Connect one from the catalog, or add a server by its command or URL."}
      </p>
    {:else}
      {#if hostState?.connectionsStatus === "error" && !isOffline}
        <div
          class="flex items-center gap-2 text-chrome-dense text-muted-foreground"
        >
          <span role="status">Could not check sign-in status.</span>
          <Button
            variant="ghost"
            size="sm"
            onclick={() => mcpStore.integrations.loadConnections(serverId)}
            >Retry</Button
          >
        </div>
      {/if}
      <McpBulkList filter={catalog.query} rows={installedRowsForBatch(serverId, visibleInstalled, scope)} {hostLabel}
        scopeName={scope?.name} label="installed" disabled={isOffline || hostState?.saving}>
        {#snippet children(pick)}
          <ul aria-label="Installed">
            {#each installedRows as { integration, heading } (integration.id)}
              {#if heading}
                <li class="pt-4 pb-1 first:pt-1">
                  <h3 class="text-chrome-dense font-medium text-muted-foreground">
                    {heading}
                  </h3>
                </li>
              {/if}
              <McpServerRow {pick}
                {serverId}
                {hostLabel}
                {integration}
                isExpanded={expanded.has(integration.id)}
                onToggle={() => toggle(integration.id)}
                onRemoved={() => removed(integration)}
                onConnect={() => {
                  connectRequest = {
                    name: integration.name,
                    url: integration.url,
                    integrationId: integration.id,
                  };
                }}
                found={mayChangeFiles ? found.forIntegration(integration.id) : null}
                {canOpenFiles}
                isChangingFile={!!found.changing}
                onOpenFile={openConfigFile}
                onFileChange={(server, place, change) =>
                  found.change(server, place, change)}
                {scope}
                choices={mcpPlaceChoices(
                  integration,
                  hostProjects,
                  projectsStore.projects,
                )}
                isReplacedHere={scope
                  ? isReplacedInScope(integration, allInstalled, scope)
                  : false}
              />
            {/each}
          </ul>
        {/snippet}
      </McpBulkList>
    {/if}
    <p class="pt-3 text-chrome-dense text-muted-foreground">
      {scope
        ? `Each switch changes ${scope.name} only. A server you add here is available in ${scope.name} only.`
        : `Their tools reach every agent on ${hostLabel}. Servers with sign-in use your own account.`}
    </p>
  </section>
{/snippet}

{#snippet foundSection()}
  <section class="flex min-w-0 flex-col gap-1" aria-labelledby="mcp-found-label-{serverId}">
    <div class="flex min-h-7 items-center justify-between gap-4">
      <h2 id="mcp-found-label-{serverId}" class="text-chrome-dense font-medium text-muted-foreground">
        On your hosts
      </h2>
      <Button
        variant="ghost"
        size="icon-sm"
        class="shrink-0 text-muted-foreground pointer-coarse:tap-area"
        disabled={isOffline || discovery.refreshing}
        onclick={() => discovery.discover(true)}
        aria-label="Read the config files on every host again"
        title="Read the config files on every host again"
      >
        <RefreshCw
          size={14}
          class={discovery.refreshing
            ? "animate-spin motion-reduce:animate-none"
            : ""}
        />
      </Button>
    </div>
    <div class="flex min-w-0 flex-col gap-4">
      {#each discovery.hosts as group (group.key)}
        <McpFoundHostSection
          found={group}
          hostLabel={group.hostId
            ? group.host.label
            : group.isMemberProject
              ? `${hostLabel} · ${group.host.label}`
              : hostLabel}
          {isOffline}
          isRefreshing={discovery.refreshing}
          canOpenFiles={!group.hostId && canOpenFiles}
          onReview={(next) => {
            addError = "";
            reviewing = { server: next, group };
          }}
          onOpen={openConfigFile}
        />
      {/each}
    </div>
    <p class="pt-3 text-chrome-dense text-muted-foreground">{FOUND_FOOTER_TEXT}</p>
  </section>
{/snippet}

{#snippet catalogSection()}
  <section class="flex flex-col gap-1" aria-labelledby="mcp-catalog-label">
    <div class="flex items-baseline justify-between gap-4">
      <h2
        id="mcp-catalog-label"
        class="text-chrome-dense font-medium text-muted-foreground"
      >
        {viewCategory?.label ?? (catalog.query.trim() ? "Catalog" : "Popular")}
      </h2>
      {#if !catalog.error && (!catalog.loading || catalog.entries.length > 0)}
        <span class="text-chrome-dense tabular-nums text-muted-foreground"
          >{catalogCountText(catalog.total)}</span
        >
      {/if}
    </div>
    {#if catalog.error}
      <div
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
      >
        <p
          role="alert"
          class="text-workspace-chrome text-(--solus-status-error)"
        >
          {catalog.error}
        </p>
        <Button
          variant="outline"
          size="sm"
          class="text-workspace-chrome pointer-coarse:min-h-11"
          onclick={() => catalog.load()}>Retry</Button
        >
      </div>
    {:else if !catalog.loading && catalog.entries.length === 0}
      <p
        class="rounded-xl border border-dashed border-border p-6 text-center text-workspace-chrome text-muted-foreground"
      >
        {catalog.query.trim()
          ? `Nothing in the catalog matches “${catalog.query.trim()}”. Paste the server URL to connect it.`
          : "No server in the catalog is in this category yet."}
      </p>
    {:else}
      <McpBulkList filter={JSON.stringify([catalog.category, catalog.query])} rows={catalogRows(catalog, installedByUrl, !!cliServer && isReady(cliServer), scope)}
        {hostLabel} scopeName={scope?.name} label="catalog" disabled={isOffline || catalog.loading || hostState?.saving}
        onInstalled={() => { catalog.setQuery(""); showView("installed"); }}>
        {#snippet children(pick)}
          <ul
            class="grid grid-cols-1 gap-x-14 transition-opacity motion-reduce:transition-none @min-[56rem]/mcp:grid-cols-2 {catalog.loading &&
            catalog.entries.length > 0
              ? 'opacity-60'
              : ''}"
            aria-label="Catalog"
            aria-busy={catalog.loading || catalog.loadingMore}
          >
            {#each catalog.entries as entry (entry.id)}
              {@render catalogRow(entry, pick)}
            {/each}
            {#if catalog.loading && catalog.entries.length === 0}
              {@render placeholderRows(8)}
            {:else if catalog.loadingMore}
              {@render placeholderRows(4)}
            {/if}
          </ul>
        {/snippet}
      </McpBulkList>
      {#if catalog.hasMore && !catalog.loading}
        {#key catalog.entries.length}
          <div class="flex justify-center" use:loadWhenNear>
            <Button
              variant="ghost"
              size="sm"
              class="text-workspace-chrome text-muted-foreground pointer-coarse:min-h-11"
              disabled={catalog.loadingMore}
              onclick={() => catalog.loadMore()}>Show more</Button
            >
          </div>
        {/key}
      {/if}
    {/if}
    <p class="pt-3 text-chrome-dense text-muted-foreground">
      Servers come from the integrations.sh catalog.
    </p>
  </section>
{/snippet}

{#if !hostState || (hostState.loading && hostState.integrations === null && !hostState.isUnsupported)}
  {@render statusLine("Loading MCP servers…")}
{:else if hostState.isUnsupported}
  <SettingsHostUnsupported feature="MCP servers" {hostLabel} />
{:else}
  <div bind:this={rootEl} class="@container/mcp flex flex-col gap-6">
    <div class="flex flex-col gap-2">
      <div
        class="flex items-center gap-2 rounded-lg border border-border bg-card px-3 transition-[border-color] duration-100 ease-in-out focus-within:border-[color-mix(in_srgb,var(--solus-accent)_45%,transparent)]"
      >
        <Search size={16} class="shrink-0 text-(--solus-text-tertiary)" />
        <Input
          bind:ref={searchEl}
          bind:value={() => catalog.query, (value) => catalog.setQuery(value)}
          placeholder="Search MCP servers, or paste a server URL"
          aria-label="Search MCP servers"
          disabled={isOffline}
          onkeydown={onSearchKeydown}
          bare
          class="h-10 min-w-0 flex-1 text-workspace-chrome"
        />
        {#if catalog.query}
          <Button
            variant="ghost"
            size="icon-sm"
            class="shrink-0 text-muted-foreground"
            onclick={() => {
              catalog.setQuery("");
              searchEl?.focus();
            }}
            aria-label="Clear the search"><X size={14} /></Button
          >
        {/if}
      </div>
      {#if isOffline}
        <p
          class="flex items-center gap-2 text-workspace-chrome text-muted-foreground"
          role="status"
        >
          <TriangleAlert size={14} class="shrink-0" />{hostLabel} is disconnected.
          This page updates when it reconnects.
        </p>
      {/if}
    </div>

    <nav
      class="flex flex-wrap gap-1.5 @min-[44rem]/mcp:hidden"
      aria-label="MCP views"
    >
      {@render viewButton("all", "All", "chip")}
      {@render viewButton("installed", "Installed", "chip")}
      {@render viewButton("found", "On your hosts", "chip")}
      {#if startupServers.byHost.has(serverId) || view === "startup"}
        {@render viewButton("startup", "Startup issues", "chip")}
      {/if}
      {#each CATALOG_CATEGORIES as category (category.id)}
        {@render viewButton(category.id, category.label, "chip")}
      {/each}
    </nav>

    <div
      class="grid grid-cols-1 gap-8 @min-[44rem]/mcp:grid-cols-[11rem_minmax(0,1fr)]"
    >
      <nav
        class="hidden flex-col gap-0.5 self-start @min-[44rem]/mcp:sticky @min-[44rem]/mcp:top-16 @min-[44rem]/mcp:flex"
        aria-label="MCP views"
      >
        {@render viewButton("all", "All", "rail")}
        {@render viewButton("installed", "Installed", "rail")}
        {@render viewButton("found", "On your hosts", "rail")}
        {#if startupServers.byHost.has(serverId) || view === "startup"}
          {@render viewButton("startup", "Startup issues", "rail")}
        {/if}
        <p class="mt-5 mb-1.5 px-2.5 text-chrome-dense text-muted-foreground">
          Categories
        </p>
        {#each CATALOG_CATEGORIES as category (category.id)}
          {@render viewButton(category.id, category.label, "rail")}
        {/each}
      </nav>

      <div class="flex min-w-0 flex-col gap-8">
        {#if typedUrl}
          <SettingsSection
            {...settingsDefinitions["mcp.section-connect-by-address"]}
          >
            <div class="flex flex-col gap-2 px-4 py-3">
              <div class="flex min-w-0 items-center gap-3">
                <McpServerIcon name={urlHost(typedUrl)} url={typedUrl} />
                <div class="min-w-0 flex-1">
                  <p
                    class="truncate text-workspace-chrome font-medium text-foreground"
                  >
                    {urlHost(typedUrl)}
                  </p>
                  <p
                    class="truncate text-chrome-dense text-(--solus-text-tertiary)"
                    title={typedUrl}
                  >
                    {typedUrl}
                  </p>
                </div>
                {#if !typedUrlProblem}{@render entryAction(
                    urlHost(typedUrl),
                    typedUrl,
                    undefined,
                    undefined,
                  )}{/if}
              </div>
              {#if typedUrlProblem}
                <p
                  role="alert"
                  class="text-chrome-dense text-(--solus-status-error)"
                >
                  {typedUrlProblem}
                </p>
              {/if}
            </div>
          </SettingsSection>
        {/if}

        {#if view === "all" || view === "installed"}
          {@render installedSection()}
        {/if}
        {#if view === "startup"}
          <McpStartupServers {serverId} {hostLabel} />
        {:else if view === "found"}
          {@render foundSection()}
        {:else if view !== "installed"}
          {@render catalogSection()}
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if reviewing}
  {@const review = reviewing}
  {#key review.server.foundId}
    <McpFoundDialog
      server={review.server}
      current={review.group.hostId
        ? null
        : (installed.find(
            (integration) => integration.id === review.server.integrationId,
          ) ?? null)}
      projectName={review.group.hostId || !review.group.projectFolder
        ? null
        : hostPathBaseName(review.group.projectFolder) ||
          review.group.projectFolder}
      hostLabel={review.group.hostId ? review.group.host.label : hostLabel}
      isAdding={review.group.adding === review.server.foundId}
      error={addError}
      onConfirm={confirmFound}
      onClose={foundDialogClosed}
    />
  {/key}
{/if}

{#if connectRequest}
  {#key connectRequest}
    <McpConnectDialog
      {serverId}
      {hostLabel}
      request={connectRequest}
      {catalog}
      onClose={connectClosed}
    />
  {/key}
{/if}
