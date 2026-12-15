<script lang="ts">
  import {
    Boxes as ArtifactIcon,
    Check as CheckIcon,
    ChevronDown as CaretDownIcon,
    Folder as FolderIcon,
    FolderGit2 as CheckoutIcon,
    GitFork as WorktreeIcon,
    Globe as GlobeIcon,
    Laptop as LaptopIcon,
    Smartphone as SmartphoneIcon,
  } from "@lucide/svelte";
  import { SvelteSet } from "svelte/reactivity";
  import {
    projectsStore,
    getSettingsContext,
    getSessionEnvironmentStore,
    getPullRequestsContext,
    getWorkspaceContext,
    serversStore,
    groupKeyFor,
    hosts,
  } from "../../contexts";
  import { devicesStore } from "../../contexts/devices/devices.store.svelte";
  import { deviceViewState } from "../devices/lib/device-view-state.svelte";
  import { gitActionsFor } from "../../lib/git-actions.svelte";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { projectDirLabel } from "../../lib/paths";
  import OpenInRow from "./OpenInRow.svelte";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import MenuRow, { type ActionRowIcon } from "./MenuRow.svelte";
  import UsageMeters from "./UsageMeters.svelte";
  import { isTaskFolderPath } from "@solus/contracts/projects";
  import { worktreeProjectRoot } from "@solus/contracts/types";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { sessionLocationRows } from "@solus/client-core/project-panel";
  import { checkoutPlace, pendingClone, projectIdOf, projectRoot as runProjectRoot, runHost, isChatRun } from "../../contexts/workspace/run-location";
  import { checkoutRow, projectRow } from "./lib/project-row";
  import {
    ENVIRONMENT_VIEWS,
    ENVIRONMENT_VIEW_LABELS,
    environmentViewFor,
    type EnvironmentView,
  } from "@solus/client-core/environment-view";
  import { environmentViewChoices } from "./lib/environment-view";
  import { sessionArtifactsStore } from "../../contexts/sessions/session-artifacts.store.svelte";
  import { isPanelItemShown } from "./lib/panel-items";
  import { hasSessionStarted } from "../../lib/sessionUtils";
  import { PLAIN_MEMBER_LINKS_NOTE } from "../input/lib/worktree-repositories";
  import MarkdownAlert from "../ui/MarkdownAlert.svelte";
  import EnvironmentFoldersMenu from "./EnvironmentFoldersMenu.svelte";

  interface Props {
    sourceId: string;
    active?: boolean;
    onOpenFiles?: () => void;
    hiddenItems: readonly string[];
  }
  let { sourceId, active = true, onOpenFiles, hiddenItems }: Props = $props();

  const settings = getSettingsContext();
  const locationRows = $derived(sessionLocationRows(settings.projectPanelCheckoutFirst).filter((row) => isPanelItemShown(hiddenItems, row.id)));
  const projectShown = $derived(isPanelItemShown(hiddenItems, "environment.folders"));
  const terminalShown = $derived(isPanelItemShown(hiddenItems, "environment.terminal"));
  const viewShown = $derived(isPanelItemShown(hiddenItems, "environment.view"));
  const mcpShown = $derived(isPanelItemShown(hiddenItems, "environment.mcp"));
  const usageShown = $derived(isPanelItemShown(hiddenItems, "environment.usage"));

  const environmentStore = getSessionEnvironmentStore();
  const session = getWorkspaceContext();
  const pullRequests = getPullRequestsContext();
  const sectionRun = $derived(session.runFor(sourceId));
  const inChat = $derived(isChatRun(sectionRun));
  const env = $derived(environmentStore.environmentFor(sectionRun));
  const detailServerId = $derived(
    serverConnections.serverIdForApi(session.apiFor(sourceId)),
  );
  const actions = $derived(gitActionsFor(sourceId, session, environmentStore, pullRequests.projects));
  const projectRoot = $derived(
    env.checkout?.repoRoot ??
      checkoutPlace(sectionRun)?.path ??
      env.status?.repoRoot ??
      (env.cwd ? worktreeProjectRoot(env.cwd) : null),
  );

  const host = $derived(serversStore.hostFor(runHost(sectionRun)));
  const hostAffinity = $derived(serversStore.affinityFor(runHost(sectionRun)));
  const me = $derived(hosts.get(detailServerId)?.me);
  const runServer = $derived(host ?? serversStore.hostFor(detailServerId));
  const runHostLabel = $derived(runServer?.label);

  const projectId = $derived(projectIdOf(sectionRun));
  const project = $derived(projectId ? projectsStore.projectOf(projectId) : undefined);
  const projectInfo = $derived(projectRow(projectDirLabel(projectRoot), project?.name));
  const checkout = $derived(inChat || !sectionRun ? null : checkoutRow(env, pendingClone(sectionRun)));
  const CheckoutTypeIcon = $derived(checkout?.kind === "worktree" || checkout?.kind === "pending"
    ? WorktreeIcon : checkout?.kind === "checkout" ? CheckoutIcon : FolderIcon);
  const HostIcon = $derived(hostAffinity?.icon ?? LaptopIcon);
  const hostLabel = $derived((sectionRun && runHostLabel) || "Host unavailable");
  const hostBadge = $derived(locationRows.length === 1 ? checkout?.label : undefined);
  const hostHint = $derived([hostAffinity?.tooltip ?? hostLabel, hostBadge].filter(Boolean).join(" · "));

  const fileManager = $derived(
    me?.may("host.local.window") ? hosts.get(detailServerId)?.capabilityRecord?.fileManager : undefined,
  );
  const mayReadFiles = $derived(me?.may("host.files.read") ?? true);
  let openInMenuOpen = $state(false);
  let openInAnchor = $state<HTMLElement | null>(null);

  const folderWork = new SvelteSet<string>();
  const hasStarted = $derived.by(() => {
    const panelSession = session.sessionFor(sourceId);
    return !!panelSession && hasSessionStarted(panelSession);
  });

  const deviceProject = $derived(active && viewShown && projectRoot ? devicesStore.project(detailServerId, projectRoot) : undefined);
  const sessionId = $derived(session.sessionFor(sourceId)?.id);
  const sessionShowsDevice = $derived(devicesStore.previewsFor(detailServerId, sessionId).length > 0);
  const showsDevices = $derived(!!deviceProject?.isMobileApp || sessionShowsDevice);
  $effect(() => {
    if (active && viewShown && showsDevices && !devicesStore.state(detailServerId) && !devicesStore.unavailable.get(detailServerId)) void devicesStore.load(detailServerId);
  });

  const artifactCount = $derived(sessionArtifactsStore.countFor(sessionId));
  $effect(() => {
    if (active && viewShown && sessionId) sessionArtifactsStore.ensure(detailServerId, sessionId);
  });
  const choiceKey = $derived(sessionId ?? sourceId);
  const viewFacts = $derived({
    chosen: environmentViewChoices.chosenFor(detailServerId, choiceKey),
    sessionShowsDevice,
    artifactCount,
    artifactsKnown: !sessionId || sessionArtifactsStore.isLoaded(sessionId) || sessionArtifactsStore.hasFailed(sessionId),
  });
  const view = $derived(environmentViewFor(viewFacts));
  const mayUseHost = $derived(me?.may("host.use") ?? true);
  const VIEW_ICON = { browser: GlobeIcon, devices: SmartphoneIcon, artifacts: ArtifactIcon } satisfies Record<EnvironmentView, ActionRowIcon>;
  let viewMenuOpen = $state(false);
  let viewMenuAnchor = $state<HTMLElement | null>(null);

  function openView(target: EnvironmentView) {
    if (target === "browser") session.openBrowser();
    else if (target === "devices") {
      deviceViewState.showRunApp(detailServerId, false);
      session.openDevices(sessionId, detailServerId);
    }
    else if (sessionId) session.openArtifacts(sessionId);
    requestInputFocus();
  }

  function chooseView(target: EnvironmentView) {
    environmentViewChoices.choose(detailServerId, choiceKey, target);
    openView(target);
  }

</script>

<div class="env">
  {#if inChat && projectShown && mayReadFiles && onOpenFiles}
    <MenuRow
      item={{
        key: "chat-files",
        label: "Files",
        icon: FolderIcon,
        hint: comboHint("global.toggle-files"),
        phase: "idle",
        disabled: !env.cwd || env.cwd === "~",
        tooltip: env.cwd ? undefined : "Send your first message to create the chat folder.",
      }}
      onActivate={onOpenFiles}
    />
  {:else if !inChat && projectShown && projectRoot && projectRoot !== "~"}
    {@const hasNoFolder = !mayReadFiles}
    {#snippet projectFavicon()}
      <ProjectFavicon projectKey={groupKeyFor(detailServerId, projectRoot)} {projectId} class="size-4" />
    {/snippet}
    <div class="split-row">
      <MenuRow
        split
        item={{
          key: "project",
          label: projectInfo.label,
          icon: FolderIcon,
          hint: comboHint("global.toggle-files"),
          phase: folderWork.size > 0 ? "loading" : "idle",
          disabled: hasNoFolder || !onOpenFiles,
          tooltip: projectInfo.tooltip,
        }}
        iconSnippet={projectFavicon}
        onActivate={() => onOpenFiles?.()}
      />
      <button
        type="button"
        class="split-caret"
        class:is-open={openInMenuOpen}
        aria-label="Open in"
        title="Open in"
        aria-haspopup="menu"
        aria-expanded={openInMenuOpen}
        disabled={hasNoFolder || (!onOpenFiles && !fileManager)}
        onclick={(event) => {
          if (openInMenuOpen) {
            openInMenuOpen = false;
            return;
          }
          openInAnchor = event.currentTarget;
          openInMenuOpen = true;
          if (projectId) void projectsStore.refreshMembers(projectId);
        }}
      >
        <CaretDownIcon size={11} />
      </button>
    </div>
    <EnvironmentFoldersMenu
      {sourceId}
      {active}
      bind:open={openInMenuOpen}
      anchor={openInAnchor}
      serverId={detailServerId}
      host={{ label: runHostLabel, isLocal: !!runServer?.local }}
      {projectRoot}
      projectName={projectDirLabel(projectRoot)}
      {fileManager}
      {onOpenFiles}
      busy={folderWork}
    />
    {#if hasStarted && isTaskFolderPath(env.cwd) && !env.repoRoot}
      {#snippet plainFolderNote()}<p class="m-0 text-pretty">{PLAIN_MEMBER_LINKS_NOTE}</p>{/snippet}
      <div class="px-2 pb-1 text-chrome-dense"><MarkdownAlert alertType="note" content={plainFolderNote} /></div>
    {/if}
  {/if}
  {#each locationRows as row (row.id)}
    {#if row.id === "environment.host"}
      <div class="flex min-h-8 min-w-0 items-center gap-2 px-2 text-(--solus-text-secondary)" title={hostHint}>
        <span class="relative inline-flex shrink-0" aria-hidden="true">
          <HostIcon size={16} />
          {#if hostBadge}
            <span class="absolute -right-1.5 -bottom-1 rounded-sm bg-(--solus-container-bg) p-px">
              <CheckoutTypeIcon size={11} />
            </span>
          {/if}
        </span>
        <span class="sr-only">Host</span>
        <span class="truncate">{hostLabel}</span>
        {#if hostBadge}<span class="sr-only">{hostBadge}</span>{/if}
      </div>
    {:else if checkout}
      <div class="flex min-h-8 min-w-0 items-center gap-2 px-2 text-(--solus-text-secondary)" title={checkout.path ?? checkout.label}>
        <CheckoutTypeIcon size={16} class="shrink-0" aria-hidden="true" />
        <span class="truncate">{checkout.name ?? checkout.label}</span>
        {#if checkout.name}
          <span class="ml-auto shrink-0 text-chrome-dense text-(--solus-text-tertiary)">{checkout.label}</span>
        {/if}
      </div>
    {/if}
  {/each}
  <div class="menu-list">
    {#if !inChat && terminalShown}
      <OpenInRow {sourceId} {active} openTerminal={() => actions.openTerminal()} />
    {/if}
    {#if viewShown}
    <div class="split-row">
      <MenuRow
        split
        item={{
          key: "view",
          label: view ? ENVIRONMENT_VIEW_LABELS[view] : "Checking session…",
          icon: VIEW_ICON[view ?? "browser"],
          badge: view === "artifacts" && artifactCount > 1 ? String(artifactCount) : undefined,
          phase: view ? "idle" : "loading",
          disabled: !view || !mayUseHost,
        }}
        onActivate={() => {
          if (view) openView(view);
        }}
      />
      <button
        type="button"
        class="split-caret"
        class:is-open={viewMenuOpen}
        aria-label="Choose what to show"
        title="Choose what to show"
        aria-haspopup="menu"
        aria-expanded={viewMenuOpen}
        disabled={!mayUseHost}
        onclick={(event) => {
          if (viewMenuOpen) {
            viewMenuOpen = false;
            return;
          }
          viewMenuAnchor = event.currentTarget;
          viewMenuOpen = true;
        }}
      >
        <CaretDownIcon size={11} />
      </button>
    </div>
    {/if}
    {#if !inChat && mcpShown && active && (projectId || runProjectRoot(sectionRun))}
      {#await import("./EnvironmentMcpRow.svelte") then { default: EnvironmentMcpRow }}
        <EnvironmentMcpRow serverId={detailServerId} place={projectId ? { projectId } : { projectPath: runProjectRoot(sectionRun)! }} />
      {/await}
    {/if}
  </div>
  <DropdownMenu.Root bind:open={viewMenuOpen}>
    <DropdownMenu.Content
      customAnchor={viewMenuAnchor?.parentElement ?? viewMenuAnchor}
      side="bottom"
      align="start"
      sideOffset={4}
      alignOffset={0}
      collisionPadding={8}
      onInteractOutside={(event) => {
        if (viewMenuAnchor?.contains(event.target as Node | null)) event.preventDefault();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        requestInputFocus();
      }}
      class="w-[min(17rem,calc(100vw-2rem))]"
    >
      {#each ENVIRONMENT_VIEWS as option (option)}
        {@const OptionIcon = VIEW_ICON[option]}
        <DropdownMenu.Item aria-checked={option === view} role="menuitemradio" onSelect={() => chooseView(option)}>
          <OptionIcon />
          <span class="min-w-0 flex-1 truncate">{ENVIRONMENT_VIEW_LABELS[option]}</span>
          {#if option === "artifacts" && artifactCount > 1}
            <DropdownMenu.Shortcut class="tabular-nums">{artifactCount}</DropdownMenu.Shortcut>
          {:else if option === view}
            <CheckIcon class="size-4 shrink-0" />
          {/if}
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
  {#if usageShown}
    <UsageMeters
      serverId={detailServerId}
      {active}
      {sourceId}
      {hiddenItems}
      antigravityModelId={sectionRun?.provider === "antigravity" ? sectionRun.modelConfig.modelId : null}
    />
  {/if}
</div>

<style>
  .env {
    display: flex;
    flex-direction: column;
    gap: 0.0625rem;
    margin-bottom: 0.5rem;
  }

  .menu-list {
    display: flex;
    flex-direction: column;
    gap: 0.0625rem;
  }
  .split-row {
    display: flex;
    align-items: stretch;
    gap: 0.0625rem;
  }
  .split-caret {
    flex-shrink: 0;
    width: 1.625rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 0.4375rem;
    background: transparent;
    color: var(--solus-text-tertiary);
    cursor: pointer;
    transition:
      background-color 0.15s ease,
      color 0.15s ease;
  }
  .split-caret:hover,
  .split-caret.is-open {
    background: var(--solus-surface-hover);
    color: var(--solus-text-primary);
  }
  .split-caret:focus-visible {
    outline: none;
    box-shadow: 0 0 0 0.125rem
      color-mix(in srgb, var(--solus-accent) 35%, transparent);
  }
  .split-caret:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .split-caret:disabled:hover {
    background: transparent;
    color: var(--solus-text-tertiary);
  }
</style>
