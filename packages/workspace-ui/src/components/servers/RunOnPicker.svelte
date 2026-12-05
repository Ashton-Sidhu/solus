<script lang="ts">
  import {
    Check as CheckIcon,
    HardDrive as DesktopTowerIcon,
    Plus as PlusIcon,
    FileKey as CopiedFilesIcon,
    RotateCw as RetryIcon,
  } from "@lucide/svelte";
  import { mergeProps } from "bits-ui";
  import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";
  import type { HostOperatingSystem, RunConfig } from "@solus/contracts/types";
  import {
    getClientShellContext,
    getWorkspaceContext,
    hostAffinityGlyph,
    hosts,
    projectsStore,
  } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Button } from "../ui/button";
  import {
    serversStore,
    type ServerItem,
    type UnknownRemoteHost,
  } from "../../contexts";
  import { repoKeyForPath, shouldShowRunOnPicker } from "./run-on";
  import {
    listRunOnHosts,
    runHasProject,
    runOnHostAction,
    runOnHostLocation,
    hostOrganizationMarks,
    type RunOnHostAction,
  } from "./lib/run-on-hosts";
  import {
    canRunOnHost,
    hostIsCloud,
    isCloudHost,
    managedHostStateLabel,
  } from "./lib/managed-host";
  import HostOperatingSystemIcon from "./HostOperatingSystemIcon.svelte";
  import MarkdownAlert from "../ui/MarkdownAlert.svelte";
  import { continueHostList, pickContinueHost, type ContinueHostRow } from "./lib/continue-on-host-picker";
  import { codebaseOf, pendingClone, projectHome, projectRoot, refusesCodebase, runHost, checkoutHost, homeHost, runDirectoryName, checkoutRoot } from "../../contexts/workspace/run-location";

  type Props = {
    requesterId: string;
    locked?: boolean;
    onChooseFolder?: (serverId: string) => void;
    onDismiss?: () => void;
    settingsHostIds?: readonly string[];
    onSelectSettingsHost?: (serverId: string) => void;
    open?: boolean;
    anchor?: HTMLElement | null;
    layerEl?: HTMLElement | null;
    paneId?: string;
    mode?: "run" | "continue";
  } & (
    | {
        variant: "project";
        projectHostId: string | null;
        onSelectProjectHost: (server: ServerItem) => void;
        run?: never;
        onRun?: never;
      }
    | {
        variant?: "chip" | "header" | "menu" | "scope";
        projectHostId?: never;
        onSelectProjectHost?: never;
        run: RunConfig;
        onRun: (next: RunConfig) => void;
      }
  );

  let {
    run,
    requesterId,
    locked = false,
    onRun,
    onChooseFolder,
    onDismiss,
    variant = "chip",
    settingsHostIds,
    onSelectSettingsHost,
    projectHostId,
    onSelectProjectHost,
    paneId,
    open = $bindable(false),
    anchor = null,
    layerEl,
    mode = "run",
  }: Props = $props();
  const isContinue = $derived(mode === "continue");

  const workspace = getWorkspaceContext();
  const draft = $derived(run && variant !== "scope" ? workspace.drafts.sessionDrafts.get(requesterId) : undefined);

  const selectedHostId = $derived(
    projectHostId ?? runHost(run) ?? LOCAL_SERVER_ID,
  );
  const selectedServer = $derived(serversStore.hostFor(selectedHostId));
  const selectedAffinity = $derived(serversStore.affinityFor(selectedHostId));
  const selectedHostOs = $derived(
    selectedServer && !selectedServer.local && "os" in selectedServer
      ? selectedServer.os
      : undefined,
  );
  const selectedHostIsCloud = $derived(hostIsCloud(selectedServer));
  const onRemoteHost = $derived(!!selectedServer && !selectedServer.local);
  const shell = getClientShellContext();
  const currentHostId = $derived(run ? checkoutHost(run) : null);
  const stayLabel = $derived(
    !shell.supportsLocalAttachments
      ? (serversStore.hostFor(currentHostId)?.label ?? "This host")
      : "Local",
  );
  const showPicker = $derived(
    variant === "scope" || variant === "project" || isContinue || shouldShowRunOnPicker({
      connectedRemoteIds: serversStore.connectedRemotes.map((host) => host.id),
      localHostId: hosts.device?.id ?? null,
      selectedHostId,
    }),
  );
  const projectHost = $derived(run && projectRoot(run) ? homeHost(run) : runHost(run));
  const projectDir = $derived(run ? (projectHome(run)?.path ?? runDirectoryName(run)) : null);
  const checkouts = $derived(
    projectHost && projectDir && projectDir !== "~"
      ? projectsStore.checkoutsOf(
          projectsStore.projectKeyFor(projectHost, projectDir),
        )
      : [],
  );
  const detectedRepoKey = $derived(
    run && currentHostId ? repoKeyForPath(
      serversStore.projectIdentitiesFor(currentHostId),
      checkoutRoot(run),
    ) : null,
  );

  let triggerEl = $state<HTMLElement | null>(null);
  let triggerTooltipOpen = $state(false);
  let sourceRepoKey = $state<string | null>(null);
  let identitiesLoadingHostId = $state<string | null>(null);

  const actionFor = (server: ServerItem): RunOnHostAction =>
    !run || variant === "scope" ? { kind: server.id === selectedHostId ? "current" : "chat" } : runOnHostAction({
      hostId: server.id,
      selectedHostId,
      run,
      checkouts,
      cloneRepoKey: sourceRepoKey,
    });
  const hasProject = $derived(
    runHasProject(projectDir, hosts.hasExecution(projectHost)),
  );
  const runOnHosts = $derived(
    variant === "scope"
      ? serversStore.executionServers.filter((server) => settingsHostIds?.includes(server.id))
      : listRunOnHosts(serversStore.executionServers, actionFor, hasProject),
  );

  const copiedFilesHome = $derived(
    sourceRepoKey && projectRoot(run) &&
      (pendingClone(run) || runOnHosts.some((server) => actionFor(server).kind === "clone"))
      ? projectHome(run)
      : null,
  );
  let copiedFilesOpen = $state(false);
  let copiedFilesRequested = $state(false);

  function configureCopiedFiles() {
    open = false;
    copiedFilesRequested = true;
    copiedFilesOpen = true;
  }

  $effect(() => {
    if (detectedRepoKey) sourceRepoKey = detectedRepoKey;
  });

  $effect(() => {
    if (!run || variant === "scope" || isContinue) return;
    const pairedId = serversStore.consumeJustPaired(requesterId);
    if (!pairedId) return;
    const server = serversStore.servers.find(
      (candidate) => candidate.id === pairedId,
    );
    if (server) chooseServer(server);
  });

  $effect(() => {
    const handler = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      if ((detail?.paneId ?? null) !== (paneId ?? null)) return;
      if (!run || variant === "scope" || isContinue || !showPicker || locked) return;
      if (triggerEl && triggerEl.offsetParent === null) return;
      open = !open;
    };
    window.addEventListener("solus:toggle-run-picker", handler);
    return () => window.removeEventListener("solus:toggle-run-picker", handler);
  });

  function hostLabel(
    server: ServerItem | UnknownRemoteHost | null | undefined,
  ) {
    if (variant === "scope" || variant === "project") return server?.label ?? "This host";
    if (!server || server.local) return stayLabel;
    if ("unknown" in server && !locked)
      return "Host removed — choose a machine";
    return server.label;
  }

  function chooseServer(server: ServerItem) {
    if (locked) return;
    if (variant === "scope") { open = false; onSelectSettingsHost?.(server.id); return; }
    if (variant === "project") {
      open = false;
      if (server.id !== projectHostId) onSelectProjectHost?.(server);
      return;
    }
    if (!run || !onRun) return;
    const action = actionFor(server);
    open = false;
    if (action.kind === "choose-folder") {
      if (hasProject) return;
      if (onChooseFolder) {
        onChooseFolder(server.id);
        return;
      }
    }
    const location = runOnHostLocation(run.location, server.id, action, sourceRepoKey);
    if (location !== run.location) onRun({ ...run, location });
  }

  function addHost() {
    open = false;
    serversStore.pairForRunOn(requesterId);
    serversStore.openAddServer();
  }

  function handleOpenChange(next: boolean) {
    open = next;
    if (next) {
      triggerTooltipOpen = false;
    }
  }

  const continueList = $derived(isContinue
    ? continueHostList({ hostId: selectedHostId, label: selectedServer?.label ?? "This host", os: selectedHostOs }, workspace.continuations.targetsFor(requesterId))
    : null);

  function chooseContinueHost(row: ContinueHostRow) {
    open = false;
    void pickContinueHost(workspace.continuations, requesterId, row);
  }

  function handleOpenAutoFocus() {
    if (isContinue) {
      void workspace.continuations.loadTargets(requesterId);
      return;
    }
    const path = run ? checkoutRoot(run) : null;
    if (variant !== "scope" && !locked && currentHostId && path && path !== "~") {
      const serverId = currentHostId;
      if (!serversStore.hasProbedIdentities(serverId)) identitiesLoadingHostId = serverId;
      void serversStore.loadProjectIdentities(serverId).finally(() => {
        if (identitiesLoadingHostId === serverId) identitiesLoadingHostId = null;
      });
    }
  }

  function handleCloseAutoFocus(event: Event) {
    event.preventDefault();
    if (open) return;
    if (copiedFilesOpen) return;
    if (variant === "scope") triggerEl?.focus();
    else if (onDismiss) onDismiss();
    else requestInputFocus();
  }

  function getTriggerTooltipOpen() {
    return triggerTooltipOpen && !open;
  }

  function setTriggerTooltipOpen(next: boolean) {
    triggerTooltipOpen = next && !open;
  }
</script>

{#snippet hostRow(row: { label: string; os?: HostOperatingSystem; cloud?: boolean; affinity?: ReturnType<typeof hostAffinityGlyph>; marks: ReturnType<typeof hostOrganizationMarks>; reason?: string | null; isCurrent: boolean; disabled: boolean }, select: () => void)}
  <DropdownMenu.Item
    data-menu-current={row.isCurrent ? "" : undefined}
    disabled={row.disabled}
    onSelect={select}
  >
    {#if row.affinity}
      {@const HostIcon = row.affinity.icon}
      <HostIcon size={14} class="shrink-0 {row.affinity.className}" />
    {:else if row.os || row.cloud}
      <HostOperatingSystemIcon
        os={row.os}
        cloud={row.cloud}
        size={14}
        class="shrink-0 text-(--solus-text-tertiary)"
      />
    {:else}
      <DesktopTowerIcon
        size={14}
        class="shrink-0 text-(--solus-text-tertiary)"
      />
    {/if}
    <span class="min-w-0 flex-1 {variant === 'scope' ? 'whitespace-normal break-words' : 'truncate'}">{row.label}</span>
    {#if row.reason}
      <span class="shrink-0 text-chrome-dense text-(--solus-text-tertiary)">{row.reason}</span>
    {/if}
    {#each row.marks as organization (organization.organizationId)}
      <span
        title={organization.name}
        aria-label={organization.name}
        class="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-(--solus-surface-hover) text-[10px] font-medium leading-none text-(--solus-text-secondary)"
        >{organization.initial}</span
      >
    {/each}
    {#if row.isCurrent}
      <CheckIcon size={14} class="shrink-0 text-(--solus-accent)" />
    {/if}
  </DropdownMenu.Item>
{/snippet}

{#snippet serverRow(server: ServerItem)}
  {@const action = actionFor(server)}
  {@const isReady = server.readiness === "ready"}
  {@render hostRow({
    label: hostLabel(server),
    os: server.local ? undefined : server.os,
    cloud: !server.local && isCloudHost(server.uplink),
    affinity: hostAffinityGlyph(server, serversStore.readinessFor(server.id)),
    marks: hostOrganizationMarks(server.uplink?.organizationIds, serversStore.organizations),
    reason: isReady ? managedHostStateLabel(server.uplink) : serversStore.readinessLabelFor(server.id),
    isCurrent: action.kind === "current",
    disabled: !isReady || !canRunOnHost(server.uplink) || (!!identitiesLoadingHostId && action.kind !== "current"),
  }, () => chooseServer(server))}
{/snippet}

{#if showPicker}
  {#if locked && !isContinue}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <span
            {...tooltipProps}
            aria-label={`Runs on ${selectedServer ? hostLabel(selectedServer) : "an unknown host"}`}
            class={variant === "header"
              ? "inline-flex min-w-0 max-w-44 items-center gap-1.5 overflow-hidden px-2 py-1 text-workspace-chrome text-(--solus-text-tertiary) pointer-coarse:max-w-32"
              : "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-(--solus-text-tertiary)"}
          >
            {#if selectedAffinity}
              {@const HostIcon = selectedAffinity.icon}
              <HostIcon
                size={14}
                class="shrink-0 {selectedAffinity.className}"
              />
            {:else if selectedHostOs || selectedHostIsCloud}
              <HostOperatingSystemIcon
                os={selectedHostOs}
                cloud={selectedHostIsCloud}
                size={14}
                class="shrink-0"
              />
            {:else}
              <DesktopTowerIcon size={14} class="shrink-0 opacity-60" />
            {/if}
            {#if variant === "header"}
              <span class="truncate">{hostLabel(selectedServer)}</span>
            {/if}
          </span>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content
        value={`Runs on ${selectedServer ? hostLabel(selectedServer) : "an unknown host"} — the host can change when no turn runs`}
      />
    </TooltipUI.Root>
  {:else}
    <DropdownMenu.Root bind:open onOpenChange={handleOpenChange}>
      <DropdownMenu.Trigger bind:ref={triggerEl}>
        {#snippet child({ props })}
          {#if variant === "menu"}
            <span {...props} class="hidden"></span>
          {:else if variant === "scope"}
            <button {...props} type="button" aria-label="Settings host: {hostLabel(selectedServer)}"
              class="inline-flex min-w-0 items-center gap-1.5 text-foreground underline decoration-dotted decoration-[color:var(--solus-text-tertiary)] underline-offset-[0.16em] hover:decoration-[color:var(--solus-text-secondary)] focus-visible:outline-2 focus-visible:outline-ring">
              {#if selectedAffinity}
                {@const HostIcon = selectedAffinity.icon}
                <HostIcon size={16} class="shrink-0 {selectedAffinity.className}" />
              {:else if selectedHostOs || selectedHostIsCloud}
                <HostOperatingSystemIcon os={selectedHostOs} cloud={selectedHostIsCloud} size={16} class="shrink-0" />
              {:else}
                <DesktopTowerIcon size={16} class="shrink-0" />
              {/if}
              <span class="text-left whitespace-normal break-words">{hostLabel(selectedServer)}</span>
            </button>
          {:else if variant === "header" || variant === "project"}
            <TooltipUI.Root
              bind:open={getTriggerTooltipOpen, setTriggerTooltipOpen}
              disabled={open}
            >
              <TooltipUI.Trigger>
                {#snippet child({ props: tooltipProps })}
                  <Button
                    {...mergeProps(tooltipProps, props)}
                    variant="ghost"
                    class="group relative h-auto min-w-0 max-w-44 gap-1.5 overflow-hidden rounded-lg px-2 py-1 text-workspace-chrome pointer-coarse:max-w-32 font-normal transition-[background-color,color,scale] duration-[var(--duration-quick)] ease-(--ease-premium) active:scale-[0.96] focus-visible:outline-none focus-visible:ring-0 after:absolute after:left-0 after:top-1/2 after:h-10 after:w-full after:-translate-y-1/2 after:content-[''] {open
                      ? 'bg-(--solus-surface-hover) text-(--solus-text-primary)'
                      : 'text-(--solus-text-tertiary) hover:bg-[color-mix(in_srgb,var(--solus-surface-hover)_60%,transparent)] hover:text-(--solus-text-secondary) focus-visible:bg-(--solus-surface-hover) focus-visible:text-(--solus-text-secondary)'}"
                  >
                    {#if onRemoteHost && selectedAffinity}
                      {@const HostIcon = selectedAffinity.icon}
                      <HostIcon
                        size={14}
                        class="shrink-0 transition-opacity duration-[var(--duration-quick)] group-hover:opacity-100 {open
                          ? 'opacity-100'
                          : 'opacity-70'} {selectedAffinity.className}"
                      />
                    {:else if selectedHostOs || selectedHostIsCloud}
                      <HostOperatingSystemIcon
                        os={selectedHostOs}
                        cloud={selectedHostIsCloud}
                        size={14}
                        class="shrink-0 text-(--solus-text-tertiary) transition-opacity duration-[var(--duration-quick)] group-hover:opacity-100 {open
                          ? 'opacity-100'
                          : 'opacity-70'}"
                      />
                    {:else}
                      <DesktopTowerIcon
                        size={14}
                        class="shrink-0 text-(--solus-text-tertiary) transition-opacity duration-[var(--duration-quick)] group-hover:opacity-100 {open
                          ? 'opacity-100'
                          : 'opacity-70'}"
                      />
                    {/if}
                    <span class="truncate">{draft?.balance === "checking" ? "Checking hosts…" : hostLabel(selectedServer)}</span>
                  </Button>
                {/snippet}
              </TooltipUI.Trigger>
              <TooltipUI.Content
                value={variant === "project" ? `Project host: ${hostLabel(selectedServer)}` : `${draft ? "Where the next session runs" : "Where the next turn runs"} — now: ${hostLabel(selectedServer)}${draft?.balance === "chosen" ? " · chosen by Auto balance" : draft?.balance === "unavailable" ? " · Auto balance unavailable, choose a host" : ""}`}
              />
            </TooltipUI.Root>
          {:else}
            <TooltipUI.Root
              bind:open={getTriggerTooltipOpen, setTriggerTooltipOpen}
              disabled={open}
            >
              <TooltipUI.Trigger>
                {#snippet child({ props: tooltipProps })}
                  <Button
                    {...mergeProps(tooltipProps, props)}
                    variant="ghost"
                    aria-label={`Run new session on ${hostLabel(selectedServer)}`}
                    class="relative size-7 rounded-full p-0 text-(--solus-text-tertiary) transition-[background-color,color,scale] hover:bg-[color-mix(in_srgb,var(--solus-accent)_7%,transparent)] hover:text-(--solus-text-primary) active:scale-[0.96] focus-visible:outline-none focus-visible:bg-(--solus-accent-light) focus-visible:text-(--solus-text-primary) focus-visible:ring-0 after:absolute after:left-1/2 after:top-1/2 after:size-10 after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']"
                  >
                    {#if selectedAffinity}
                      {@const HostIcon = selectedAffinity.icon}
                      <HostIcon
                        size={14}
                        class="shrink-0 {selectedAffinity.className}"
                      />
                    {:else if selectedHostOs || selectedHostIsCloud}
                      <HostOperatingSystemIcon
                        os={selectedHostOs}
                        cloud={selectedHostIsCloud}
                        size={14}
                        class="shrink-0"
                      />
                    {:else}
                      <DesktopTowerIcon size={14} class="shrink-0 opacity-60" />
                    {/if}
                  </Button>
                {/snippet}
              </TooltipUI.Trigger>
              <TooltipUI.Content
                value={`Run new session on ${hostLabel(selectedServer)}`}
              />
            </TooltipUI.Root>
          {/if}
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        portalProps={{ to: layerEl ?? undefined }}
        side={variant === "scope" || variant === "project" ? "bottom" : "top"}
        align="start"
        sideOffset={6}
        collisionPadding={8}
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
        customAnchor={anchor ?? undefined}
        class="{variant === 'scope' ? 'w-[min(32rem,calc(100vw-2rem))]' : 'w-[300px]'} p-0 text-workspace-chrome [&_.menu-row]:text-workspace-chrome"
      >
        <div class="max-h-[288px] overflow-y-auto p-1.5">
          <DropdownMenu.Label>{isContinue ? "Continue on another host" : variant === "scope" ? "Settings host" : identitiesLoadingHostId ? "Loading project…" : "Run on"}</DropdownMenu.Label>
          {#if continueList}
            {#if continueList.state === "loading"}
              <p role="status" class="truncate px-2 py-1.5 text-chrome-dense text-(--solus-text-tertiary)">Loading hosts</p>
            {:else if continueList.state === "failed"}
              <DropdownMenu.Item closeOnSelect={false} onSelect={() => void workspace.continuations.loadTargets(requesterId)}>
                <RetryIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
                <span class="min-w-0 flex-1 truncate" title={continueList.message}>{continueList.message}</span>
                <span class="shrink-0 text-chrome-dense text-(--solus-text-tertiary)">Retry</span>
              </DropdownMenu.Item>
            {:else}
              {#each continueList.rows as row (row.hostId)}
                {@render hostRow({ ...row, marks: [], disabled: row.reason !== null }, () => chooseContinueHost(row))}
              {/each}
              {#if continueList.rows.length === 1}
                <p class="truncate px-2 py-1.5 text-chrome-dense text-(--solus-text-tertiary)">No other host</p>
              {/if}
              {#if continueList.stayingNote}
                <div class="px-1 pt-1.5 text-chrome-dense" data-testid="continue-staying-note">
                  <MarkdownAlert alertType="note">
                    {#snippet content()}{continueList.stayingNote}{/snippet}
                  </MarkdownAlert>
                </div>
              {/if}
            {/if}
          {/if}
          {#if draft && workspace.settings.hostBalancing.enabled}
            {#await import("./AutoBalanceRow.svelte") then { default: AutoBalanceRow }}
              <AutoBalanceRow {draft} />
            {/await}
          {/if}
          {#if !isContinue}
            {#each runOnHosts as server (server.id)}
              {@render serverRow(server)}
            {/each}
          {/if}
          {#if run && variant !== "scope" && !isContinue}
            {#each serversStore.unreadHosts as unread (unread.answer)}
              {#if unread.state === "loading"}
                <p role="status" class="truncate px-2 py-1.5 text-chrome-dense text-(--solus-text-tertiary)">{unread.text}</p>
              {:else}
                <DropdownMenu.Item closeOnSelect={false} onSelect={() => serversStore.retryHosts(unread.answer)}>
                  <RetryIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
                  <span class="min-w-0 flex-1 truncate">{unread.text}</span>
                  <span class="shrink-0 text-chrome-dense text-(--solus-text-tertiary)">Retry</span>
                </DropdownMenu.Item>
              {/if}
            {/each}
          {/if}
          {#if run && variant !== "scope" && !isContinue}
          <DropdownMenu.Separator />
          {#if copiedFilesHome}
            <DropdownMenu.Item onSelect={configureCopiedFiles}>
              <CopiedFilesIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
              <span class="min-w-0 flex-1 truncate">Configure copied files…</span>
            </DropdownMenu.Item>
          {/if}
          <DropdownMenu.Item onSelect={addHost}>
            <PlusIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
            <span class="min-w-0 flex-1 truncate">Add a host…</span>
          </DropdownMenu.Item>
          {/if}
        </div>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
{/if}

{#if copiedFilesHome && copiedFilesRequested}
  {#await import("./CopiedFilesDialog.svelte") then { default: CopiedFilesDialog }}
    <CopiedFilesDialog
      bind:open={copiedFilesOpen}
      serverId={copiedFilesHome.serverId}
      cwd={copiedFilesHome.path}
      codebaseId={refusesCodebase(run) ? null : codebaseOf(run)}
      onClose={() => (onDismiss ? onDismiss() : requestInputFocus())}
    />
  {/await}
{/if}
