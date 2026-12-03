<script lang="ts">
  import {
    Boxes as ArtifactIcon,
    Check as CheckIcon,
    ChevronDown as CaretDownIcon,
    Folder as FolderIcon,
    Globe as GlobeIcon,
    Laptop as LaptopIcon,
    Smartphone as SmartphoneIcon,
  } from "@lucide/svelte";
  import { SvelteSet } from "svelte/reactivity";
  import {
    codebasesStore,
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
  import { isTaskFolderPath } from "@solus/contracts/codebases";
  import { worktreeProjectRoot } from "@solus/contracts/types";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { checkoutPlace, codebaseOf, projectRoot as runProjectRoot, runHost, isChatRun } from "../../contexts/workspace/run-location";
  import { projectRow } from "./lib/project-row";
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
    /** The tab or draft whose run this section describes — see `ProjectPanel`. */
    sourceId: string;
    active?: boolean;
    onOpenFiles?: () => void;
    /** The person's hidden panel items. A hidden row unmounts, and its reads stop. */
    hiddenItems: readonly string[];
  }
  let { sourceId, active = true, onOpenFiles, hiddenItems }: Props = $props();

  const projectShown = $derived(isPanelItemShown(hiddenItems, "environment.project"));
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

  // The host this session was dispatched to, or a draft will dispatch to. It
  // governs which actions can run — local is the unmarked case, so the
  // affinity glyph is null for it.
  const host = $derived(serversStore.hostFor(runHost(sectionRun)));
  const hostAffinity = $derived(serversStore.affinityFor(runHost(sectionRun)));
  /** What this client may do on the host: a guest opens no terminal, browser, or device here (permissions.md). */
  const me = $derived(hosts.get(detailServerId)?.me);
  // The project row marks the machine the work runs on: a laptop glyph for
  // this machine, the name for a remote one. A run with no recorded host runs
  // on the host this tab talks to.
  const runServer = $derived(host ?? serversStore.hostFor(detailServerId));
  const runHostLabel = $derived(runServer?.label);

  // The row shows one name: the codebase of the run, else its project. The
  // menu of the row reads the list of codebases while the row shows.
  const codebaseId = $derived(codebaseOf(sectionRun));
  const codebase = $derived(codebaseId ? codebasesStore.codebaseOf(codebaseId) : undefined);
  const project = $derived(
    projectRow({
      projectName: projectDirLabel(projectRoot),
      codebaseName: codebase?.name ?? null,
      hostLabel: runHostLabel,
      isLocalHost: !!runServer?.local,
    }),
  );

  // The project row's caret opens a menu of the folders of the run, each with
  // the places that can show it: the files pane here, and the host's file
  // manager. The file manager opens on the host's own screen, so only a local
  // connection is offered it.
  const fileManager = $derived(
    me?.may("host.local.window") ? hosts.get(detailServerId)?.capabilityRecord?.fileManager : undefined,
  );
  const mayReadFiles = $derived(me?.may("host.files.read") ?? true);
  let openInMenuOpen = $state(false);
  let openInAnchor = $state<HTMLElement | null>(null);

  // The folder commands of the menu that run now: the row shows that it works.
  const folderWork = new SvelteSet<string>();
  // The folders of a session exist on its host once it has started.
  const hasStarted = $derived.by(() => {
    const panelSession = session.sessionFor(sourceId);
    return !!panelSession && hasSessionStarted(panelSession);
  });

  // Builds are for projects that build a mobile app (at the root or in a
  // subfolder), or a conversation already showing a device.
  const deviceProject = $derived(active && viewShown && projectRoot ? devicesStore.project(detailServerId, projectRoot) : undefined);
  const sessionId = $derived(session.sessionFor(sourceId)?.id);
  const sessionShowsDevice = $derived(devicesStore.previewsFor(detailServerId, sessionId).length > 0);
  const showsDevices = $derived(!!deviceProject?.isMobileApp || sessionShowsDevice);
  $effect(() => {
    if (active && viewShown && showsDevices && !devicesStore.state(detailServerId) && !devicesStore.unavailable.get(detailServerId)) void devicesStore.load(detailServerId);
  });

  // The view row: the browser, the builds, or this session's Artifacts
  // surface, which also lists what its delegation tree made. The list is read
  // once; changes arrive as events.
  const artifactCount = $derived(sessionArtifactsStore.countFor(sessionId));
  $effect(() => {
    if (active && viewShown && sessionId) sessionArtifactsStore.ensure(detailServerId, sessionId);
  });
  // A draft has no session yet; its choice is kept under the draft.
  const choiceKey = $derived(sessionId ?? sourceId);
  const viewFacts = $derived({
    chosen: environmentViewChoices.chosenFor(detailServerId, choiceKey),
    sessionShowsDevice,
    artifactCount,
    // A draft has no session, so it has no artifacts to wait for. A failed
    // read counts as answered; the Artifacts surface shows the failure.
    artifactsKnown: !sessionId || sessionArtifactsStore.isLoaded(sessionId) || sessionArtifactsStore.hasFailed(sessionId),
  });
  // Null until the session's artifacts answer: the row waits rather than
  // naming Browser and then changing to Artifacts.
  const view = $derived(environmentViewFor(viewFacts));
  /** A guest opens no browser or device on the host, as the rows before this one. */
  const mayUseHost = $derived(me?.may("host.use") ?? true);
  const VIEW_ICON = { browser: GlobeIcon, devices: SmartphoneIcon, artifacts: ArtifactIcon } satisfies Record<EnvironmentView, ActionRowIcon>;
  let viewMenuOpen = $state(false);
  let viewMenuAnchor = $state<HTMLElement | null>(null);

  function openView(target: EnvironmentView) {
    if (target === "browser") session.openBrowser();
    // Devices opens on the simulators, not on Builds.
    else if (target === "devices") {
      deviceViewState.showRunApp(detailServerId, false);
      session.openDevices(sessionId, detailServerId);
    }
    // A draft has no session, so it has no Artifacts surface yet.
    else if (sessionId) session.openArtifacts(sessionId);
    requestInputFocus();
  }

  function chooseView(target: EnvironmentView) {
    environmentViewChoices.choose(detailServerId, choiceKey, target);
    openView(target);
  }

</script>

<div class="env">
  <!-- The project anchors the card and opens its files; chats have no project. -->
  {#if !inChat && projectShown && projectRoot}
    <!-- Split row in the Git rows' language: the row opens the folder in
         Solus, the caret offers the other places that can show it. -->
    {@const hasNoFolder = !mayReadFiles}
    {#snippet projectFavicon()}
      <ProjectFavicon projectKey={groupKeyFor(detailServerId, projectRoot)} {codebaseId} class="size-4" />
    {/snippet}
    <div class="split-row">
      <MenuRow
        split
        item={{
          key: "project",
          label: project.label,
          icon: FolderIcon,
          badge: project.badge,
          badgeIcon: runServer?.local ? LaptopIcon : undefined,
          hint: comboHint("global.toggle-files"),
          phase: folderWork.size > 0 ? "loading" : "idle",
          // A new chat has no folder until its first prompt, so no files yet.
          disabled: hasNoFolder || !onOpenFiles,
          tooltip: project.tooltip,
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
    <!-- A folder of a task folder with no repository holds links to the files of its original. -->
    {#if hasStarted && isTaskFolderPath(env.cwd) && !env.repoRoot}
      {#snippet plainFolderNote()}<p class="m-0 text-pretty">{PLAIN_MEMBER_LINKS_NOTE}</p>{/snippet}
      <div class="px-2 pb-1 text-chrome-dense"><MarkdownAlert alertType="note" content={plainFolderNote} /></div>
    {/if}
  {/if}
  <div class="menu-list">
    {#if !inChat && terminalShown}
      <OpenInRow {sourceId} {active} openTerminal={() => actions.openTerminal()} />
    {/if}
    <!-- One row for what the environment shows. The row opens this session's
         view; the caret lets the user choose another, kept for the session. -->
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
    <!-- The servers of the session's codebase, else its project, each with its switch there; the module loads with the row. -->
    {#if !inChat && mcpShown && active && (codebaseId || runProjectRoot(sectionRun))}
      {#await import("./EnvironmentMcpRow.svelte") then { default: EnvironmentMcpRow }}
        <EnvironmentMcpRow serverId={detailServerId} place={codebaseId ? { codebaseId } : { projectPath: runProjectRoot(sectionRun)! }} />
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
  <!-- Subscription quota closes the section: what's left to spend in this
       environment, per provider. -->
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
  /* Split-button, as in GitSection: the row and its caret read as one unit. */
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
