<script lang="ts">
  import { tick, untrack } from "svelte";
  import { Plus, RefreshCw } from "@lucide/svelte";
  import { getWorkspaceContext, hosts } from "../../contexts";
  import { Button } from "../ui/button";
  import InstalledSkills from "./installed-skills/InstalledSkills.svelte";
  import SettingsHostUnsupported from "./SettingsHostUnsupported.svelte";
  import SkillAddFlow from "./skill-add/SkillAddFlow.svelte";
  import { skillAddFlowForHost } from "./skill-add/skill-add-flow.svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { HostApi } from "@solus/client-core/host-api";
  import type { RemoteSkill } from "@solus/contracts/types";
  import { supportsSettingsSurface } from "@solus/client-core/host-capabilities";
  import { skillsForHost } from "./skills.store.svelte";
  import { skillsPageRequest } from "./lib/skills-page-request.svelte";
  import { toasts } from "../../lib/toasts";
  import { checkoutPlace, runHost } from "../../contexts/workspace/run-location";

  interface Props { serverId: string; api: HostApi; hostLabel: string }
  let { serverId, api, hostLabel }: Props = $props();
  const workspace = getWorkspaceContext();
  const inventory = $derived(skillsForHost(serverId));
  const flow = $derived(skillAddFlowForHost(serverId));
  const capabilities = $derived(hosts.get(serverId)?.capabilityRecord);
  const isSupported = $derived(supportsSettingsSurface(capabilities, "skills"));
  const canInstall = $derived(capabilities?.skillsInstall === true);
  const canManage = $derived(capabilities?.skillsManage === true);
  const canReadSources = $derived(capabilities?.skillsFromSource === true);
  const canPreview = $derived(capabilities?.skillsPreview === true);
  // svelte-ignore state_referenced_locally
  let isAdding = $state(skillAddFlowForHost(serverId).installing);
  let addFlowEl = $state<{ focus(): void } | null>(null);
  const audience = $derived(inventory.scope === "member" ? `your agents on ${hostLabel}` : `every agent and project on ${hostLabel}`);

  $effect(() => {
    const targetApi = api;
    const targetInventory = inventory;
    if (canManage) void targetInventory.load(targetApi);
  });
  $effect(() => {
    const targetServerId = serverId;
    const targetApi = api;
    const targetInventory = inventory;
    if (!canManage) return;
    return serverConnections.onReadinessChange((changedServerId, readiness) => {
      if (changedServerId === targetServerId && readiness === "ready") void targetInventory.load(targetApi);
    });
  });
  $effect(() => {
    if (!skillsPageRequest.isAddAsked || capabilities === undefined) return;
    untrack(() => {
      skillsPageRequest.isAddAsked = false;
      if (canInstall) void openAdd();
    });
  });

  async function openAdd() {
    isAdding = true;
    await tick();
    addFlowEl?.focus();
  }

  function closeAdd() {
    isAdding = false;
    if (!flow.installing) flow.reset();
  }

  function refreshCommands(targetServerId: string) {
    const activeTabId = workspace.activeTabId;
    const activeServerId = (activeTabId ? runHost(workspace.runFor(activeTabId)) : undefined)
      ?? workspace.fallbackServerId;
    if (activeServerId !== targetServerId) return;
    const cwd = checkoutPlace(workspace.activeSession?.run ?? workspace.defaultRunConfig)?.path ?? null;
    void workspace.lifecycle.refreshPluginCommands(cwd, activeTabId || undefined, { onlyIfStale: false });
  }

  async function installOne(skill: RemoteSkill, githubToken: string | undefined): Promise<string | null> {
    if (await inventory.install(api, skill, canManage, serverConnections.eventsFor(serverId), githubToken)) return null;
    const error = inventory.errors.get(skill.id) ?? "Could not install the skill. Try again.";
    toasts.error(`Could not install ${skill.name}`, { description: error });
    return error;
  }

  async function remove(name: string): Promise<boolean> {
    const targetServerId = serverId;
    if (!await inventory.remove(api, name)) return false;
    toasts.success(`${name} removed globally`);
    refreshCommands(targetServerId);
    return true;
  }
</script>

{#if capabilities === undefined}
  <p class="py-8 text-center text-workspace-chrome text-muted-foreground" role="status">Checking skill support…</p>
{:else if !isSupported}
  <SettingsHostUnsupported feature="Skills" {hostLabel} />
{:else}

  {#if isAdding}
    <SkillAddFlow bind:this={addFlowEl} {flow} {serverId} {api} {hostLabel} {canReadSources} {canPreview} verb="Install" audience={hostLabel}
      description="From skills.sh, a GitHub repository, or a website. Installs for {audience}."
      tokenAllowed isPresent={(skill) => inventory.isInstalled(skill)} present={inventory.skills} installOne={installOne}
      installProgress={inventory.installProgress} doneNote="New sessions on {hostLabel} can use them now."
      oninstalled={() => refreshCommands(serverId)} onclose={closeAdd} />
  {:else}
    <section class="flex flex-col gap-3" aria-labelledby="installed-skills-label-{serverId}">
      <div class="flex items-center justify-between gap-3">
        <h2 id="installed-skills-label-{serverId}" class="flex items-baseline gap-2 text-workspace-chrome font-medium text-foreground">
          Installed
          {#if inventory.skills.length > 0}<span class="font-normal text-muted-foreground tabular-nums">{inventory.skills.length}</span>{/if}
        </h2>
        <div class="flex shrink-0 items-center gap-1">
          {#if canManage}
            <Button variant="ghost" size="icon" class="text-muted-foreground pointer-coarse:tap-area" onclick={() => inventory.load(api)}
              disabled={inventory.loading || inventory.busy !== null} aria-label="Refresh installed skills" title="Refresh">
              <RefreshCw size={14} class={inventory.loading ? "animate-spin motion-reduce:animate-none" : ""} />
            </Button>
          {/if}
          <Button variant="outline" class="pointer-coarse:min-h-11" onclick={openAdd} disabled={!canInstall}><Plus size={14} />Add skill</Button>
        </div>
      </div>
      {#if canManage}
        <InstalledSkills {inventory} {api} {hostLabel} canRead={canPreview} onremove={remove} />
      {:else}
        <p class="text-workspace-chrome text-muted-foreground">Update Solus on {hostLabel} to manage installed skills.</p>
      {/if}
    </section>
  {/if}
{/if}
