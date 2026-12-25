<script lang="ts">
  import HostUpdateRow from "./HostUpdateRow.svelte";
  import { Check as CheckIcon, Copy as CopyIcon, FolderGit2 as WorktreeIcon, GitBranch as GitBranchIcon } from "@lucide/svelte";
  import { getSessionSidebarStore, getWorkspaceContext, managedHostsStore, serversStore, type ServerItem } from "../../contexts";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import { liveActivityClock } from "../../lib/shared-clock";
  import PresenceStack from "../presence/PresenceStack.svelte";
  import { formatCompactElapsed } from "../project-panel/lib/rail-agents";
  import SessionStatusGlyph from "../session/SessionStatusGlyph.svelte";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import TaskIcon from "../ui/TaskIcon.svelte";
  import { GitPullRequestIcon } from "../ui/octicons";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { runningSessionRows } from "./lib/running-sessions";
  import { hostHasManagedCompute, isCloudHost } from "../servers/lib/managed-host";
  import { Button } from "../ui/button";
  import { Switch } from "../ui/switch";
  import { settingsSyncStore } from "../../contexts/app/settings-sync.store.svelte";
  import { toasts } from "../../lib/toasts";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import { relativeTime } from "../../lib/relative-time";
  import { SETUP_PROVIDERS } from "../servers/lib/host-onboarding";
  import type { HostSetupSession } from "../servers/host-setup.store.svelte";
  import HostNameRow from "./HostNameRow.svelte";
  import { serviceMachineDeletionText } from "@solus/client-core/known-host";

  interface Props {
    host: ServerItem;
    setup: HostSetupSession;
    onOpenTab: (tab: string) => void;
  }

  let { host, setup, onOpenTab }: Props = $props();
  let addressCopied = $state(false);
  let testing = $state(false);
  let isConfirmingRemove = $state(false);

  const workspace = getWorkspaceContext();
  const sidebarStore = getSessionSidebarStore();
  const running = $derived(runningSessionRows(workspace, sidebarStore, host.id));
  let now = $state(Date.now());
  $effect(() => {
    if (running.length === 0) return;
    return liveActivityClock.subscribe((value) => { now = value; });
  });
  const hasManagedCompute = $derived(hostHasManagedCompute(host));
  const isCloud = $derived(isCloudHost(host.uplink));
  const serviceMachine = $derived(host.uplink?.serviceMachine);
  const principal = $derived(hosts.get(host.id).me.principal);
  const isShared = $derived(!isCloud && (principal === "org-member" || principal === "guest"));

  async function remove() {
    if (isCloud) await managedHostsStore.delete(host.id);
    else await serversStore.remove(host.id);
  }

  const github = $derived(setup.readiness?.github);
  const reachability = $derived(
    [
      serversStore.readinessLabelFor(host.id),
      setup.lastCheckedAt ? `checked ${relativeTime(setup.lastCheckedAt)}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  );
  const signedInProviders = $derived(
    SETUP_PROVIDERS.filter(
      (provider) => setup.readiness?.agents?.[provider.id]?.signedIn,
    ).map((provider) => provider.label),
  );

  async function testConnection() {
    testing = true;
    try {
      await serversStore.connectNow(host.id);
      await setup.refreshReadiness();
    } finally {
      testing = false;
    }
  }

  const syncSettings = $derived(settingsSyncStore.switchOf(host.id));
  const isReady = $derived(serversStore.readinessFor(host.id).readiness === "ready");

  async function setSyncSettings(next: boolean) {
    try {
      await settingsSyncStore.setSwitch(host.id, next);
    } catch (error) {
      toasts.error("Could not change Sync settings", { description: error instanceof Error ? error.message : String(error) });
    }
  }

  function copyAddress() {
    void navigator.clipboard.writeText(host.url);
    addressCopied = true;
    setTimeout(() => (addressCopied = false), 1500);
  }
</script>

<SettingsSection label="Running here">
  {#each running as session (session.id)}
    <button
      type="button"
      class="flex w-full items-center gap-3 overflow-hidden px-4 py-3 text-left hover:bg-(--wash-1)"
      onclick={() => void workspace.revealSession(session.id, host.id)}
    >
      <SessionStatusGlyph attention={session.attention} live={session.live} />
      <span class="flex min-w-0 flex-1 flex-col gap-1">
        <span class="flex min-w-0 items-center gap-2">
          <span class="min-w-0 truncate text-workspace-chrome">{session.title}</span>
          {#if session.people.length > 0}
            <PresenceStack people={session.people} size={16} max={3} activeUserId={session.activeUserId} />
          {/if}
        </span>
        <span class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-chrome-dense text-muted-foreground">
          {#if session.model}
            <span class="flex shrink-0 items-center gap-1">
              <ProviderMark mark={session.providerMark} size={11} transparent />
              {session.model}
              <span class="opacity-70">· {session.effort}</span>
            </span>
          {/if}
          {#if session.branch}
            <span class="flex min-w-0 items-center gap-1" title={session.isWorktree ? "Branch in a worktree" : "Branch"}>
              {#if session.isWorktree}
                <WorktreeIcon size={12} class="shrink-0" />
              {:else}
                <GitBranchIcon size={12} class="shrink-0" />
              {/if}
              <span class="truncate">{session.branch}</span>
            </span>
          {/if}
          {#if session.pullRequest}
            <span class="flex shrink-0 items-center gap-1" title="Pull request">
              <GitPullRequestIcon size={12} class="shrink-0" />
              #{session.pullRequest.number}{#if session.pullRequest.count > 1}&nbsp;+{session.pullRequest.count - 1}{/if}
            </span>
          {/if}
          {#if session.task}
            <span class="flex min-w-0 items-center gap-1" title="Issue">
              <TaskIcon size={12} class="shrink-0" />
              <span class="truncate">{session.task}</span>
            </span>
          {/if}
          {#if session.project || session.folder}
            <span class="flex min-w-0 items-center gap-1">
              {#if session.groupKey}
                <ProjectFavicon projectKey={session.groupKey} projectId={session.projectId} class="size-3 shrink-0" />
              {/if}
              <span class="truncate" title={session.project ? "Project" : "Folder"}>{session.project ?? session.folder}</span>
            </span>
          {/if}
        </span>
      </span>
      <span class="flex shrink-0 flex-col items-end gap-1 text-chrome-dense text-muted-foreground">
        {#if session.state}
          <span class="first-letter:uppercase @max-[30rem]/pane:hidden">{session.state}</span>
        {/if}
        {#if session.runStartedAt > 0}
          <span class="font-mono tabular-nums" title="Time this turn has run">{formatCompactElapsed(now - session.runStartedAt)}</span>
        {/if}
      </span>
    </button>
  {:else}
    <p class="px-4 py-3.5 text-workspace-chrome text-muted-foreground">No sessions are running on this host.</p>
  {/each}
</SettingsSection>

<SettingsSection label="Machine">
  {#key host.id}
    <HostNameRow {host} environment />
    <HostNameRow {host} />
  {/key}
  <HostUpdateRow {host} />
  <SettingsRow label="Reachable" description={reachability}>
    {#snippet control()}
      <Button
        variant="outline"
        size="sm"
        class="pointer-coarse:min-h-11"
        disabled={testing}
        onclick={() => void testConnection()}
      >
        {testing ? "Testing…" : "Test"}
      </Button>
    {/snippet}
  </SettingsRow>

  <SettingsRow label="Address" description={host.url}>
    {#snippet control()}
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground pointer-coarse:tap-area"
        onclick={copyAddress}
        aria-label="Copy host address"
      >
        {#if addressCopied}
          <CheckIcon size={13} class="text-(--solus-status-complete)" />
        {:else}
          <CopyIcon size={13} />
        {/if}
      </Button>
    {/snippet}
  </SettingsRow>
</SettingsSection>

{#if serviceMachine}
  <SettingsSection label="Service machine">
    <SettingsRow
      label={`Made for ${serviceMachine.serviceName}`}
      description={serviceMachineDeletionText(serviceMachine)}
    >
      {#snippet control()}
        {#if serviceMachine.canKeep}
          <Button
            variant="outline"
            size="sm"
            class="pointer-coarse:min-h-11"
            disabled={managedHostsStore.busy?.serverId === host.id}
            onclick={() => void managedHostsStore.keep(host.id)}
          >
            {managedHostsStore.busy?.serverId === host.id && managedHostsStore.busy.action === "keep" ? "Keeping…" : "Keep this machine"}
          </Button>
        {/if}
      {/snippet}
    </SettingsRow>
  </SettingsSection>
{/if}

{#if !settingsSyncStore.isSignedIn}
  <SettingsSection label="Settings">
    <SettingsRow
      label="Sync settings"
      description={!isReady
        ? "Connect to this host to change it."
        : syncSettings === false
          ? "Off · this host keeps its own settings."
          : "On · a change to your settings on a synced host also goes to this host."}
    >
      {#snippet control()}
        <Switch
          checked={syncSettings ?? true}
          disabled={!isReady || syncSettings === null || !!settingsSyncStore.saving.get(host.id)}
          onCheckedChange={(next) => void setSyncSettings(next)}
          aria-label="Sync settings"
        />
      {/snippet}
    </SettingsRow>
  </SettingsSection>
{/if}

<SettingsSection label="Readiness">

  <SettingsRow
    label="GitHub"
    description={github?.solusToken
      ? `Connected · ${github.solusLogin ?? "this host"}`
      : "Not connected — this host cannot clone or push yet"}
  >
    {#snippet control()}
      {@render openTab("git", !!github?.solusToken)}
    {/snippet}
  </SettingsRow>

  <SettingsRow
    label="Coding providers"
    description={signedInProviders.length > 0
      ? `Signed in · ${signedInProviders.join(", ")}`
      : "None signed in — this host cannot take a session yet"}
  >
    {#snippet control()}
      {@render openTab("providers", signedInProviders.length > 0)}
    {/snippet}
  </SettingsRow>

  <SettingsRow
    label="Projects folder"
    description={setup.readiness?.projectsRoot ?? "Not reported by this host"}
  >
    {#snippet control()}
      {@render openTab("environment", !!setup.readiness?.projectsRoot)}
    {/snippet}
  </SettingsRow>
</SettingsSection>

{#if !host.local}
  <SettingsSection label="Danger zone">
    <SettingsRow
      label={hasManagedCompute ? "Delete this machine" : isCloud ? "Remove this machine" : isShared ? "Remove from your hosts" : "Forget this host"}
      description={isConfirmingRemove
        ? hasManagedCompute ? `Delete ${host.label} and its disk? This cannot be undone.`
          : isCloud ? `Remove ${host.label} from the organization? Its operator must set it up again to bring it back.`
            : `Remove ${host.label}? You will need to pair with it again.`
        : hasManagedCompute ? "Deletes the machine and its disk. Its sessions stay in your history."
          : isCloud ? "Removes it from the organization. Only an organization owner or admin can. Solus keeps running on it until its operator stops it."
            : isShared ? "The owner keeps it. You can add it again from the organization."
              : "Removes it here and from your Solus account. Solus keeps running on it."}
    >
      {#snippet control()}
        {#if isConfirmingRemove}
          <span class="flex gap-2">
            <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" onclick={() => (isConfirmingRemove = false)}>Cancel</Button>
            <Button variant="destructive" size="sm" class="pointer-coarse:min-h-11" disabled={managedHostsStore.busy?.serverId === host.id} onclick={() => void remove()}>
              {hasManagedCompute ? "Delete" : "Remove"}
            </Button>
          </span>
        {:else}
          <Button variant="destructive" size="sm" class="pointer-coarse:min-h-11" onclick={() => (isConfirmingRemove = true)}>
            {hasManagedCompute ? "Delete" : isShared ? "Remove" : "Forget"}
          </Button>
        {/if}
      {/snippet}
    </SettingsRow>
  </SettingsSection>
{/if}

{#snippet openTab(tab: string, satisfied: boolean)}
  <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => onOpenTab(tab)}>
    {satisfied ? "Configure" : "Set up"}
  </Button>
{/snippet}
