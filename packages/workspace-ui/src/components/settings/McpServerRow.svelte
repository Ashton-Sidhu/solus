<script lang="ts">
  /**
   * One installed MCP server on the MCP page: its state in a few words and the
   * one action that changes it, with its account, OAuth client, and tools one step
   * down, and Rename and Remove in its menu. Connect opens the connect dialog.
   * Each tool's switch saves at once, so a tool can be turned off after the sign-in too.
   * A command (docs/plans/mcp-first-class.md §7.7) shows its line and its
   * process state instead of an address, its process actions, its values in
   * place of an account, and Edit for its line, folder, and names. Only a
   * person with `host.admin` edits or starts one; the row says why to others.
   * A server on the host's loopback says Not running when nothing listens on
   * its port (§9.3), in a neutral color, and lists its tools when it runs again.
   * Its menu turns all its tools off or on, and, for a server that came from
   * another tool's config file, opens that file or deletes the entry there
   * (§8.8). A server with every tool off says Off. Where it is available and
   * on (docs/plans/project-mcp-servers.md) is "Where it runs" in its menu
   * (`McpServerPlacesMenu`), and in a scope, the switch of that place beside
   * the menu (`McpServerScope`).
   * Until a server is connected, its details are the add dialog's timeline
   * (docs/plans/mcp-add-server.md): the server, its sign-in, then its tools.
   * The Atlassian CLI server (docs/plans/atlassian-cli-server.md) has the
   * steps of its setup in place of the sign-in, and, connected, its account,
   * site, sign-in method, CLI version, and the switch for Rovo commands.
   */
  import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, CirclePause, CircleX, Ellipsis, LoaderCircle, Pencil, Search, SquareTerminal, ToggleLeft, ToggleRight, Trash2 } from "@lucide/svelte";
  import { availabilityLabel, type McpPlaceChoice, type McpScope } from "@solus/client-core/mcp-scope";
  import { tick, untrack, type Snippet } from "svelte";
  import type { FoundPlace, FoundServer, Integration, IntegrationFoundChange } from "@solus/contracts/integration-types";
  import { COMMAND_ADMIN_ONLY, commandLineText } from "@solus/contracts/integrations/command-server";
  import { NOT_RUNNING_LABEL, foundDeleteQuestion, notRunningText, type FoundFileAction } from "@solus/contracts/integrations/found-server-labels";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import * as Popover from "../ui/popover";
  import * as Tooltip from "../ui/tooltip";
  import IntegrationConnectForm from "./IntegrationConnectForm.svelte";
  import IntegrationExtraAccounts from "./IntegrationExtraAccounts.svelte";
  import McpServerIcon from "./McpServerIcon.svelte";
  import McpConfirmPopover from "./McpConfirmPopover.svelte";
  import McpFoundFileItems from "./McpFoundFileItems.svelte";
  import McpCliSkipNote from "./McpCliSkipNote.svelte";
  import McpToolSwitches from "./McpToolSwitches.svelte";
  import McpServerScope from "./McpServerScope.svelte";
  import McpServerPlacesMenu from "./McpServerPlacesMenu.svelte";
  import IntegrationOAuthClientForm from "./IntegrationOAuthClientForm.svelte";
  import McpCommandLine from "./McpCommandLine.svelte";
  import McpCommandActions from "./McpCommandActions.svelte";
  import McpCommandProcess from "./McpCommandProcess.svelte";
  import McpIdleStopField from "./McpIdleStopField.svelte";
  import McpAuthWordsField from "./McpAuthWordsField.svelte";
  import StepRail from "../steps/StepRail.svelte";
  import AtlassianCliConnection from "./atlassian-cli/AtlassianCliConnection.svelte";
  import AtlassianCliSetupRail from "./atlassian-cli/AtlassianCliSetupRail.svelte";
  import { ATLASSIAN_LOGO_ADDRESS, cliSetupStatusText, isCliIntegration } from "./atlassian-cli/lib/cli-setup-steps";
  import { McpCommandForm } from "./lib/mcp-command.svelte";
  import { mcpStore } from "../../contexts/mcp";
  import { hosts } from "../../contexts";
  import { IntegrationLabels, urlHost } from "./lib/integration-labels";
  import { signInWords } from "./lib/connect-timeline";
  import { mcpRowIsOpen } from "./lib/mcp-row-open";
  import { matchesSearch } from "../../lib/search-match";
  import { SearchField } from "../ui/search-field";

  interface Props {
    serverId: string;
    hostLabel: string;
    integration: Integration;
    isExpanded: boolean;
    onToggle: () => void;
    onRemoved: () => void;
    onConnect: () => void;
    /** The entry of another tool's config file this server came from, when the host found one. */
    found: FoundServer | null;
    canOpenFiles: boolean;
    isChangingFile: boolean;
    onOpenFile: (place: FoundPlace) => void;
    /** The error's words, or null when the file changed. */
    onFileChange: (server: FoundServer, place: FoundPlace, change: IntegrationFoundChange) => Promise<string | null>;
    /** The project or codebase of the page's scope, or null for all projects. */
    scope: McpScope | null;
    /** The projects and codebases of the host, each with the server's switch there. */
    choices: McpPlaceChoice[];
    /** A more specific server of the same name replaces it in the scope. */
    isReplacedHere: boolean;
  }

  let { serverId, hostLabel, integration, isExpanded, onToggle, onRemoved, onConnect, found, canOpenFiles, isChangingFile, onOpenFile, onFileChange, scope, choices, isReplacedHere }: Props = $props();
  let fileDelete = $state<FoundFileAction | null>(null);
  let isConfirmingFileDelete = $state(false);
  let fileError = $state("");

  let isRenaming = $state(false);
  let renameDraft = $state("");
  let isConfirmingRemove = $state(false);
  let menuTriggerEl = $state<HTMLElement | null>(null);
  let removeButtonEl = $state<HTMLElement | null>(null);
  /** The open editor of a command's line, folder, and names. */
  let commandEditor = $state<McpCommandForm | null>(null);

  const hostState = $derived(mcpStore.integrations.states.get(serverId));
  const connection = $derived(hostState?.connections.get(integration.id) ?? null);
  const flow = $derived(hostState?.connectFlows.get(integration.id) ?? null);
  const labels = $derived(new IntegrationLabels(integration));
  const status = $derived(labels.statusText(connection));
  const toolsListable = $derived(labels.canListTools(connection));
  const isBusy = $derived(!!hostState?.saving);
  const isOffline = $derived(!!hostState?.isDisconnected);
  /** The person closed the row while a sign-in ran: their close wins over the sign-in that opened it. */
  let isClosedByPerson = $state(false);
  // A running sign-in shows in the body, so the row opens by itself while it runs.
  const isOpen = $derived(mcpRowIsOpen({ isExpanded, isSignInRunning: !!flow && flow.kind !== "failed", isClosedByPerson }));
  const showConnect = $derived(status.canConnect && !isOpen && hostState?.connectionsStatus === "loaded");
  const offersOAuthClientSetup = $derived(integration.auth.kind === "oauth");
  const disabledTools = $derived(new Set(integration.disabledTools));
  const toolList = $derived(hostState?.tools.get(integration.id));
  /** Every tool is off, as far as the listed tools show: agents get nothing from it. */
  const isOff = $derived(!!toolList?.length && toolList.every((tool) => disabledTools.has(tool.name)));
  const toolsOnCount = $derived(toolList?.filter((tool) => !disabledTools.has(tool.name)).length ?? 0);
  /** A short list needs no search; a long one (Lovable lists 49) does. */
  const offersToolSearch = $derived((toolList?.length ?? 0) > 8);
  let toolQuery = $state("");
  /** The tool search shows as an icon until the person opens it. */
  let isSearchingTools = $state(false);
  let toolSearchEl = $state<HTMLInputElement | null>(null);
  let toolSearchButtonEl = $state<HTMLElement | null>(null);
  /** The tools whose title, name, or description holds every word of the search. */
  const shownTools = $derived(toolQuery.trim() && toolList
    ? toolList.filter((tool) => matchesSearch(`${tool.title ?? ""} ${tool.name} ${tool.description ?? ""}`, toolQuery))
    : toolList);
  const cliSkips = $derived(hostState?.facts.get(integration.id)?.cliSkips ?? []);
  const isNotRunning = $derived(!!hostState?.processes.isNotRunning(integration));
  // An integration is personal: only its owner changes it (docs/plans/access-model.md §2.7).
  const canEdit = $derived(hosts.get(serverId)?.me.may("edit", { kind: "integration", id: integration.id, role: integration.role }) ?? true);
  const isCommand = $derived(integration.kind === "stdio");
  /** The server runs Atlassian's CLI: its connection is a setup in steps. */
  const isCli = $derived(isCliIntegration(integration));
  /** The setup in a few words while it is in progress, such as "Installing". */
  const cliStatus = $derived(isCli && !toolsListable ? cliSetupStatusText(mcpStore.cliSetups.states.get(serverId)?.setup ?? null) : null);
  /** A command or a `headers` server: the person's values stand in for a sign-in (docs/plans/mcp-add-server.md). */
  const takesValues = $derived(labels.valueNames.length > 0);
  // A command runs as code on the host: only `host.admin` changes or starts it (§7.2).
  const mayRunCommands = $derived(hosts.get(serverId)?.me.may("host.admin") ?? true);
  const processStatus = $derived(hostState?.processes.statusOf(integration, connection, mayRunCommands) ?? null);
  /** The row's short state: a command's process, or that a loopback server does not run, else the sign-in. */
  // A running command shows its icon alone: the word adds nothing to the green check.
  const rowStatus = $derived<{ text: string; tone: "ready" | "muted" | "attention" | "error"; isIconOnly?: boolean }>(isOff
    ? { text: "Off", tone: "muted" }
    : cliStatus ? cliStatus
    : processStatus && (status.tone === "ready" || !status.canConnect)
    ? { text: processStatus.label, tone: processStatus.tone, isIconOnly: processStatus.state === "running" }
    : isNotRunning && (status.tone === "ready" || !status.canConnect)
      ? { text: NOT_RUNNING_LABEL, tone: "muted" }
      : { text: status.text, tone: status.tone });
  const subtitle = $derived(integration.launch ? commandLineText(integration.launch) : isCli ? "Atlassian CLI" : urlHost(integration.url));
  /** Not connected yet: the details are the add dialog's timeline, with the sign-in step open. */
  const showsSetupSteps = $derived(!isCommand && integration.auth.kind !== "none" && !toolsListable);
  const setupSteps = $derived([
    { key: "server", title: "Server", hint: [subtitle, signInWords(integration.auth)].filter(Boolean).join(" · "), state: "done" as const },
    { key: "sign-in", title: takesValues ? "Values" : "Sign in", hint: takesValues ? "Each value is a secret, saved for you alone on this host." : "Give Solus access to its tools.", state: "current" as const },
    { key: "tools", title: "Choose tools", hint: takesValues ? "Enter the values to see its tools." : "Connect to see its tools.", state: "next" as const },
  ]);

  /** The chevron and the tile: close also closes a row that a running sign-in opened. */
  function toggleOpen() {
    if (isOpen) {
      isClosedByPerson = true;
      if (isExpanded) onToggle();
      return;
    }
    isClosedByPerson = false;
    onToggle();
  }

  function setTool(toolName: string, isOn: boolean) {
    if (!canEdit) return;
    const next = new Set(integration.disabledTools);
    if (isOn) next.delete(toolName);
    else next.add(toolName);
    void mcpStore.integrations.update(serverId, { id: integration.id, disabledTools: [...next] });
  }

  /** Turns every listed tool off, or all of them on. A tool the server adds later is on. */
  async function setAllTools(isOn: boolean) {
    if (!canEdit) return;
    if (isOn) {
      void mcpStore.integrations.update(serverId, { id: integration.id, disabledTools: [] });
      return;
    }
    if (!hostState?.tools.has(integration.id)) await mcpStore.integrations.loadTools(serverId, integration.id);
    const names = mcpStore.integrations.states.get(serverId)?.tools.get(integration.id)?.map((tool) => tool.name) ?? [];
    if (names.length) void mcpStore.integrations.update(serverId, { id: integration.id, disabledTools: names });
  }

  async function openToolSearch() {
    isSearchingTools = true;
    await tick();
    toolSearchEl?.focus();
  }

  async function closeToolSearch() {
    isSearchingTools = false;
    await tick();
    toolSearchButtonEl?.focus();
  }

  /** A delete from another tool's file asks first, once the menu has closed. */
  function startFileDelete(action: FoundFileAction) {
    fileError = "";
    fileDelete = action;
    requestAnimationFrame(() => { isConfirmingFileDelete = true; });
  }

  async function confirmFileDelete() {
    if (!found || !fileDelete) return;
    const error = await onFileChange(found, fileDelete.place, "delete");
    if (error) fileError = error;
    else isConfirmingFileDelete = false;
  }

  // The row says where the setup of the CLI stands, open or not.
  $effect(() => {
    if (!isCli) return;
    const hostId = serverId;
    const id = integration.id;
    return untrack(() => mcpStore.cliSetups.watch(hostId, id));
  });

  // Tools load once the row is open and the host can list them; never for a server the person has not connected, or one that does not run.
  $effect(() => {
    if (isOpen && toolsListable && !isNotRunning && !hostState?.tools.has(integration.id) && !hostState?.toolErrors.has(integration.id)) {
      void mcpStore.integrations.loadTools(serverId, integration.id);
    }
  });

  function startRename() {
    if (!isOpen) onToggle();
    isRenaming = true;
    renameDraft = integration.name;
  }

  async function saveRename() {
    const name = renameDraft.trim();
    if (!name || name === integration.name) { isRenaming = false; return; }
    if (await mcpStore.integrations.update(serverId, { id: integration.id, name })) isRenaming = false;
  }

  /** A command or a `headers` server without values asks for them in place: there is no sign-in page. */
  function enterValues() {
    if (!isOpen) onToggle();
    void mcpStore.integrations.connect(serverId, integration.id);
  }

  function editCommand() {
    if (!isOpen) onToggle();
    commandEditor = new McpCommandForm(serverId, () => mayRunCommands, integration);
  }

  async function saveCommand() {
    if (commandEditor && await commandEditor.save()) commandEditor = null;
  }

  /** The confirm opens beside the menu button once the menu has closed and handed focus back. */
  function startRemove() {
    isRenaming = false;
    mcpStore.integrations.clearWriteError(serverId);
    requestAnimationFrame(() => { isConfirmingRemove = true; });
  }

  async function remove() {
    if (await mcpStore.integrations.remove(serverId, integration.id)) {
      isConfirmingRemove = false;
      onRemoved();
    }
  }
</script>

{#snippet field(label: string, content: Snippet)}
  <!-- One row of the card, as a Settings row reads: its label in a column of its
       own once there is room, its content and actions beside it. -->
  <div class="flex min-w-0 flex-col gap-2 py-3.5 @min-[40rem]/pane:grid @min-[40rem]/pane:grid-cols-[9rem_minmax(0,1fr)] @min-[40rem]/pane:items-start @min-[40rem]/pane:gap-6">
    <p class="text-workspace-chrome leading-7 font-medium text-foreground">{label}</p>
    <div class="flex min-w-0 flex-col @min-[40rem]/pane:min-h-7 @min-[40rem]/pane:justify-center">{@render content()}</div>
  </div>
{/snippet}

{#snippet account()}
  <IntegrationConnectForm {serverId} integrationId={integration.id} integrationName={integration.name} />
  <IntegrationExtraAccounts {serverId} {integration} />
{/snippet}

{#snippet scopes()}
  <McpAuthWordsField {serverId} {integration} kind="scopes" {canEdit} />
{/snippet}

{#snippet headerNames()}
  <McpAuthWordsField {serverId} {integration} kind="headers" {canEdit} />
{/snippet}

{#snippet oauthClient()}
  <IntegrationOAuthClientForm {serverId} {integration} />
{/snippet}

{#snippet command()}
  <McpCommandLine {integration} editor={commandEditor} canEdit={mayRunCommands && canEdit && !isBusy && !isOffline}
    editBlockedReason={mayRunCommands ? null : COMMAND_ADMIN_ONLY} {isOffline} onEdit={editCommand} onCancel={() => { commandEditor = null; }} onSave={() => void saveCommand()} />
{/snippet}

{#snippet cliCopies()}
  <McpCliSkipNote skips={cliSkips} />
{/snippet}

{#snippet tools()}
  {@const list = hostState?.tools.get(integration.id)}
  {@const toolError = hostState?.toolErrors.get(integration.id)}
  {#if !toolsListable}
    <p class="text-workspace-chrome text-muted-foreground">{labels.valueNames.length > 0 ? "Enter the values to see its tools." : "Connect to see its tools."}</p>
  {:else if isNotRunning}
    <p class="text-workspace-chrome text-muted-foreground">{notRunningText(integration.name, hostLabel)}</p>
  {:else if toolError}
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p role="alert" class="text-workspace-chrome text-(--solus-status-error)">{toolError}</p>
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => mcpStore.integrations.loadTools(serverId, integration.id)}>Retry</Button>
    </div>
  {:else if !list}
    <p role="status" class="flex items-center gap-2 text-workspace-chrome text-muted-foreground"><LoaderCircle size={14} class="animate-spin motion-reduce:animate-none" />Loading tools…</p>
  {:else if list.length === 0}
    <p class="text-workspace-chrome text-muted-foreground">This server lists no tools.</p>
  {:else}
    {#if shownTools?.length}
      <div class="rounded-lg border border-border/70 px-3 py-1">
        <McpToolSwitches integrationName={integration.name} tools={shownTools} {disabledTools} isDisabled={isBusy || isOffline} onToggle={setTool} class="max-h-[36rem]" isQuiet />
      </div>
    {:else}
      <p role="status" class="rounded-lg border border-dashed border-border/70 px-3 py-6 text-center text-workspace-chrome text-muted-foreground">No tools match “{toolQuery.trim()}”.</p>
    {/if}
    {#if !isRenaming && !isConfirmingRemove && hostState?.writeError}
      <p role="alert" class="mt-2 break-words text-chrome-dense text-(--solus-status-error)">{hostState.writeError}</p>
    {/if}
  {/if}
{/snippet}

<!-- A tile in the Installed grid, drawn as a catalog entry is. Open, it spans
     the grid as a card, and the tiles after it flow on below. -->
<li class="min-w-0 {isOpen ? 'col-span-full my-2 rounded-xl border border-border bg-white px-4 pt-1 pb-2 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_4px_12px_-6px_rgb(0_0_0/0.08)] dark:bg-card dark:shadow-none' : '-mx-3 rounded-xl px-3 py-3 transition-colors duration-100 hover:bg-muted/50'}"
  data-testid="integration-row" data-integration-id={integration.id}>
  <div class="flex min-w-0 items-center gap-3 {isOpen ? 'py-2' : ''}">
    <button
      type="button"
      class="flex min-w-0 flex-1 items-center gap-3.5 overflow-hidden rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
      aria-expanded={isOpen}
      aria-label="{integration.name}, {availabilityLabel(integration, choices)}, {status.text}{isNotRunning ? `, ${NOT_RUNNING_LABEL}` : ''}"
      onclick={toggleOpen}
    >
      <McpServerIcon name={integration.name} url={isCli ? ATLASSIAN_LOGO_ADDRESS : integration.url} serverIcon={integration.icon} />
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="flex min-w-0 items-center gap-2">
          <span class="truncate text-workspace-chrome leading-5 font-medium text-foreground">{integration.name}</span>
          <!-- The state sits beside the name, so it reads with the server it names. -->
          <span title={rowStatus.isIconOnly ? rowStatus.text : undefined} class="flex max-w-[50%] shrink-0 items-center gap-1.5 overflow-hidden text-chrome-dense leading-5 {rowStatus.tone === 'error' ? 'text-(--solus-status-error)' : rowStatus.tone === 'attention' ? 'text-(--solus-status-permission)' : 'text-muted-foreground'}">
            {#if rowStatus.tone === "ready"}<CircleCheck size={14} class="shrink-0 text-(--solus-status-complete)" aria-hidden="true" />
            {:else if rowStatus.tone === "error"}<CircleX size={14} class="shrink-0" aria-hidden="true" />
            {:else if rowStatus.tone === "attention"}<CircleAlert size={14} class="shrink-0" aria-hidden="true" />
            {:else}<CirclePause size={14} class="shrink-0" aria-hidden="true" />{/if}
            <span class={rowStatus.isIconOnly ? "sr-only" : "truncate"}>{rowStatus.text}</span>
          </span>
        </span>
        <!-- Open, a command's line shows in full below, so the header shows its name and state alone. -->
        {#if !(isCommand && isOpen)}
          <span class="truncate text-chrome-dense leading-5 text-muted-foreground {isCommand ? 'font-mono' : ''}">{subtitle}</span>
        {/if}
      </span>
    </button>
    {#if showConnect && takesValues}
      <Button variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" disabled={isOffline}
        onclick={enterValues} aria-label="Enter the values of {integration.name}">Enter values</Button>
    {:else if showConnect}
      <Button variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" disabled={isOffline}
        onclick={onConnect} aria-label="{connection ? 'Reconnect' : 'Connect'} {integration.name}">{connection ? "Reconnect" : "Connect"}</Button>
    {/if}
    {#if isCommand && isOpen}
      <McpCommandActions {serverId} {integration} {mayRunCommands} />
    {/if}
    {#if scope}
      <McpServerScope {serverId} {integration} {scope} {isReplacedHere} isDisabled={!canEdit || isBusy || isOffline} />
    {/if}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button {...props} bind:ref={menuTriggerEl} variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground pointer-coarse:tap-area" disabled={isBusy || isOffline} aria-label="More actions for {integration.name}">
            <Ellipsis size={16} />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(18rem,calc(100vw-2rem))]">
        <DropdownMenu.Item disabled={!canEdit} onSelect={startRename}><Pencil size={14} />Rename</DropdownMenu.Item>
        {#if isCommand}
          <DropdownMenu.Item disabled={!canEdit || !mayRunCommands} onSelect={editCommand}><SquareTerminal size={14} />Edit command</DropdownMenu.Item>
        {/if}
        <McpServerPlacesMenu {serverId} {integration} {choices} {mayRunCommands} isDisabled={!canEdit || isBusy} />
        {#if toolsListable && !isNotRunning}
          <DropdownMenu.Item disabled={!canEdit} onSelect={() => setAllTools(false)}><ToggleLeft size={14} />Turn off all tools</DropdownMenu.Item>
          {#if disabledTools.size}<DropdownMenu.Item disabled={!canEdit} onSelect={() => setAllTools(true)}><ToggleRight size={14} />Turn on all tools</DropdownMenu.Item>{/if}
        {/if}
        {#if found}
          <McpFoundFileItems server={found} showTurnOff={false} {canOpenFiles} onOpen={onOpenFile} onAction={startFileDelete} />
          <DropdownMenu.Separator />
        {/if}
        <DropdownMenu.Item variant="destructive" disabled={!canEdit} onSelect={startRemove}><Trash2 size={14} />Remove…</DropdownMenu.Item>
        {#if !canEdit}
          <p class="px-2 py-1.5 text-xs text-muted-foreground">Only its owner can change this server.</p>
        {/if}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    <Popover.Root bind:open={isConfirmingRemove}>
      <Popover.Content customAnchor={menuTriggerEl} side="bottom" align="end" sideOffset={6} collisionPadding={8}
        class="w-[min(18rem,calc(100vw-2rem))] gap-3 p-3.5 text-workspace-chrome lg:text-workspace-chrome" aria-label="Remove {integration.name}"
        onOpenAutoFocus={(event) => { event.preventDefault(); removeButtonEl?.focus(); }}>
        <div class="flex flex-col gap-1">
          <p class="font-medium text-foreground">Remove {integration.name}?</p>
          <p class="text-pretty text-(--solus-text-secondary)">{isCommand
            ? `Agents on ${hostLabel} lose its tools. Its process stops, and your values for it are removed.`
            : takesValues
              ? `Agents on ${hostLabel} lose its tools, and your values for it are removed.`
              : `Agents on ${hostLabel} lose its tools. You can add it again from the catalog.`}</p>
        </div>
        {#if hostState?.writeError}
          <p role="alert" class="break-words text-(--solus-status-error)">{hostState.writeError}</p>
        {/if}
        <div class="flex justify-end gap-2">
          <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" onclick={() => { isConfirmingRemove = false; }} disabled={isBusy}>Cancel</Button>
          <Button bind:ref={removeButtonEl} variant="destructive" size="sm" class="pointer-coarse:min-h-11" onclick={remove} disabled={isBusy}>{isBusy ? "Removing…" : "Remove"}</Button>
        </div>
      </Popover.Content>
    </Popover.Root>
    {#if found}
      <McpConfirmPopover bind:open={isConfirmingFileDelete} anchor={menuTriggerEl} title="{fileDelete?.label ?? 'Delete'}?"
        text={fileDelete ? `${foundDeleteQuestion(found.name, fileDelete.place)} It stays in Solus.` : ""} action="Delete" busyAction="Deleting…"
        isBusy={isChangingFile} error={fileError} onConfirm={confirmFileDelete} />
    {/if}
    <!-- The tile opens the details too; the chevron shows that it does. -->
    <Button variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground pointer-coarse:tap-area" onclick={toggleOpen}
      aria-label="{isOpen ? 'Hide' : 'Show'} the details of {integration.name}" aria-expanded={isOpen}>
      <ChevronDown size={16} class="transition-transform duration-150 motion-reduce:transition-none {isOpen ? 'rotate-180' : ''}" />
    </Button>
  </div>

  {#if isOpen}
    <!-- Inset to the name above it once there is room, so the details read as the
         server's. A hairline sits under the header and between rows, as in a RowCard. -->
    <div class="flex flex-col border-t border-border/70 @min-[30rem]/pane:ml-11.5 [&>*+*]:relative [&>*+*]:before:absolute [&>*+*]:before:inset-x-0 [&>*+*]:before:top-0 [&>*+*]:before:h-px [&>*+*]:before:bg-border/70">
      {#if isRenaming}
        <form class="flex flex-wrap items-center gap-2 py-3.5" onsubmit={(event) => { event.preventDefault(); void saveRename(); }}>
          <!-- svelte-ignore a11y_autofocus -->
          <Input bind:value={renameDraft} aria-label="Name of {integration.name}" class="h-8 min-w-0 flex-1 text-workspace-chrome" autofocus
            onkeydown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); isRenaming = false; } }} />
          <Button variant="ghost" size="default" class="text-muted-foreground pointer-coarse:min-h-11" onclick={() => { isRenaming = false; }}>Cancel</Button>
          <Button type="submit" size="default" class="pointer-coarse:min-h-11" disabled={isBusy || !renameDraft.trim()}>{isBusy ? "Saving…" : "Save"}</Button>
        </form>
      {/if}
      {#if isRenaming && hostState?.writeError}
        <p role="alert" class="break-words pb-3.5 text-workspace-chrome text-(--solus-status-error)">{hostState.writeError}</p>
      {/if}
      {#if isCommand}
        <div class="flex min-w-0 flex-col gap-3 py-3.5">
          {@render command()}
          <McpCommandProcess {serverId} {integration} {mayRunCommands} inCard />
          <McpIdleStopField {serverId} {integration} isDisabled={!mayRunCommands || !canEdit || isBusy || isOffline} />
        </div>
      {/if}
      {#if showsSetupSteps}
        <!-- Not connected yet: the add dialog's timeline, with the sign-in step open. -->
        <div class="py-3.5 text-workspace-chrome">
          {#if isCli}
          <AtlassianCliSetupRail {serverId} integrationId={integration.id} {hostLabel} {isOffline} before={setupSteps.slice(0, 1)} after={setupSteps.slice(2)} />
          {:else}
          <StepRail steps={setupSteps}>
            {#snippet detail(step)}
              {#if step.key === "sign-in"}
                <div class="mt-3 flex min-w-0 flex-col gap-4">
                  {#if offersOAuthClientSetup}
                    {@render oauthClient()}
                  {/if}
                  {@render account()}
                  {#if offersOAuthClientSetup}
                    {@render field("Scopes", scopes)}
                  {/if}
                  {#if integration.auth.kind === "headers"}
                    {@render field("Headers", headerNames)}
                  {/if}
                </div>
              {/if}
            {/snippet}
          </StepRail>
          {/if}
        </div>
      {:else}
      <!-- The tools come first and take the card's full width: they are what a
           connected server is for. The list is in a bordered box of its own, so a
           long list scrolls inside a visible edge. The sign-in rows follow. -->
      <div class="flex min-w-0 flex-col gap-3 pt-4 pb-5">
        <div class="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p class="mr-auto flex items-baseline gap-2 text-base font-semibold tracking-[-0.01em] text-foreground">
            Tools
            {#if toolList?.length && toolsListable && !isNotRunning}
              <span class="text-chrome-dense font-normal text-muted-foreground tabular-nums">{toolsOnCount} of {toolList.length} on</span>
            {/if}
          </p>
          <!-- Turn all off and on are in the server's menu. -->
          {#if offersToolSearch && toolsListable && !isNotRunning}
            {#if isSearchingTools || toolQuery}
              <!-- Escape clears a search first, then closes the field; a closed field lets Escape close what holds the page. -->
              <SearchField bind:value={toolQuery} bind:ref={toolSearchEl} placeholder="Search tools" class="max-w-64 basis-48 text-workspace-chrome"
                onkeydown={(event) => {
                  if (event.key !== "Escape") return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (toolQuery) toolQuery = "";
                  else closeToolSearch();
                }} />
            {:else}
              <Tooltip.Root>
                <Tooltip.Trigger>
                  {#snippet child({ props })}
                    <Button {...props} bind:ref={toolSearchButtonEl} variant="ghost" size="icon-sm" class="shrink-0 text-(--solus-text-secondary) pointer-coarse:tap-area"
                      aria-label="Search the tools of {integration.name}" onclick={openToolSearch}><Search size={16} /></Button>
                  {/snippet}
                </Tooltip.Trigger>
                <Tooltip.Content value="Search tools" />
              </Tooltip.Root>
            {/if}
          {/if}
        </div>
        {@render tools()}
      </div>
      {#if offersOAuthClientSetup}
        {@render field("OAuth client", oauthClient)}
        {@render field("Scopes", scopes)}
      {/if}
      {#if integration.auth.kind === "headers"}
        {@render field("Headers", headerNames)}
      {/if}
      {#if isCli}
        <AtlassianCliConnection {serverId} integrationId={integration.id} integrationName={integration.name} {hostLabel} {isOffline} {field} />
      {:else if integration.auth.kind !== "none" && !integration.usesHostCredentials}
        {@render field(takesValues ? "Values" : "Account", account)}
      {/if}
      {/if}
      {#if cliSkips.length}
        {@render field("Other copies", cliCopies)}
      {/if}
      {#if hostState?.facts.get(integration.id)?.instructions}
        <details class="group py-3.5 text-workspace-chrome">
          <summary class="-ml-1 flex min-h-7 w-fit cursor-pointer list-none items-center gap-2 rounded-md px-1 font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            Instructions for the agent<ChevronRight size={16} class="shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" />
          </summary>
          <!-- The server's own words, quoted in a quiet well that scrolls when they run long. -->
          <p class="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-muted/60 px-3.5 py-3 text-chrome-dense leading-relaxed text-(--solus-text-secondary)" data-testid="integration-instructions">{hostState.facts.get(integration.id)?.instructions}</p>
        </details>
      {/if}
    </div>
  {/if}
</li>
