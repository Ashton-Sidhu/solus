<script lang="ts">
  import { ChevronRight as CaretRightIcon } from "@lucide/svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { isSolusToolEnabled } from "@solus/contracts/agent-tools";
  import { Button } from "../ui/button";
  import { Switch } from "../ui/switch";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import PolicyLockNote from "./policy/PolicyLockNote.svelte";
  import { solusToolsPolicyLock } from "./policy/managed-setting.svelte";
  import { serversStore } from "../../contexts";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { solusToolLabel } from "@solus/client-core/apply-settings";
  import { matchingToolGroups, groupEnabled, groupPatch, groupSummary } from "./lib/solus-tool-groups";

  let { serverId, searchQuery = "" }: { serverId: string; searchQuery?: string } = $props();
  const config = $derived(hostSettingsStore.configFor(serverId));
  const preferences = $derived(config?.solusTools);
  const isConnected = $derived(serversStore.readinessFor(serverId).readiness === "ready");
  const error = $derived.by(() => {
    if (config && !isConnected) return "Host disconnected.";
    if (config && !preferences) return "Update or restart this host to configure Solus tools.";
    return hostSettingsStore.errorFor(serverId, "solusTools");
  });
  const groups = $derived(matchingToolGroups(searchQuery));
  const locked = $derived(!preferences || !isConnected || hostSettingsStore.isSaving(serverId, "solusTools"));
  const policyLock = $derived(solusToolsPolicyLock(serverId));
  const isToolLocked = (name: string) => policyLock?.lockedTools.has(name) === true;
  const expanded = new SvelteSet<string>();

  function isExpanded(group: (typeof groups)[number]): boolean {
    return expanded.has(group.id) || group.visibleTools.length < group.tools.length;
  }

  function toggle(groupId: string) {
    if (expanded.has(groupId)) expanded.delete(groupId);
    else expanded.add(groupId);
  }
</script>

<SettingsSection
  label="Solus tools"
  description="Tools agents on this host can call. Off applies now; on applies to new sessions."
  visible={groups.length > 0}
>
  {#snippet action()}
    {#if error}
      <div class="flex items-center gap-2 text-workspace-chrome" role="alert">
        <span class="text-destructive">{error}</span>
        <button type="button" class="underline" onclick={() => hostSettingsStore.load(serverId)}>Retry</button>
      </div>
    {:else if !preferences}
      <span class="text-workspace-chrome text-muted-foreground" role="status">Loading…</span>
    {/if}
  {/snippet}
  {#if policyLock}
    <PolicyLockNote message={policyLock.message} class="px-4 py-3.5" />
  {/if}
  {#each groups as group (group.id)}
    {@const open = isExpanded(group)}
    <SettingsRow label={group.label} description={groupSummary(group.tools, preferences)} bodyVisible={open}>
      {#snippet control()}
        <div class="flex items-center gap-1.5">
          <Switch
            aria-label={`Enable all ${group.label.toLowerCase()} tools`}
            checked={!!preferences && groupEnabled(group.tools, preferences)}
            disabled={locked || group.tools.some(isToolLocked)}
            onCheckedChange={(enabled) => void hostSettingsStore.update(serverId, { solusTools: groupPatch(group.tools, enabled) })}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground pointer-coarse:tap-area"
            aria-label={open ? `Hide ${group.label.toLowerCase()} tools` : `Show ${group.label.toLowerCase()} tools`}
            aria-expanded={open}
            aria-controls={`solus-tools-${group.id}`}
            onclick={() => toggle(group.id)}
          >
            <CaretRightIcon size={13} class="transition-transform duration-150 motion-reduce:transition-none {open ? 'rotate-90' : ''}" />
          </Button>
        </div>
      {/snippet}
      {#snippet body()}
        <ul id={`solus-tools-${group.id}`} class="flex flex-col divide-y divide-border rounded-lg border border-border">
          {#each group.visibleTools as name (name)}
            <li class="flex items-center justify-between gap-4 px-3 py-2">
              <div class="min-w-0">
                <div class="truncate text-workspace-chrome text-(--solus-text-primary)">{solusToolLabel(name)}</div>
                <code class="block truncate font-[family-name:var(--solus-code-font-family)] text-[0.8125em] text-muted-foreground">{name}</code>
              </div>
              <Switch
                aria-label={solusToolLabel(name)}
                checked={!!preferences && isSolusToolEnabled(name, preferences)}
                disabled={locked || isToolLocked(name)}
                onCheckedChange={(enabled) => void hostSettingsStore.update(serverId, { solusTools: { [name]: enabled } })}
              />
            </li>
          {/each}
        </ul>
      {/snippet}
    </SettingsRow>
  {/each}
</SettingsSection>
