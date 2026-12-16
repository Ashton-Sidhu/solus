<script lang="ts">
  import { untrack } from "svelte";
  import { codexToolApprovalRows } from "@solus/client-core/provider-instances";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import type { CodexToolApproval } from "@solus/contracts/provider-instances";
  import { ProviderInstancesStore } from "./provider-instances.store.svelte";
  import { Button } from "../ui/button";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsRow from "./SettingsRow.svelte";

  let { serverId }: { serverId: string } = $props();
  const providerInstancesStore = new ProviderInstancesStore();
  const view = $derived(providerInstancesStore.view(serverId));
  const rows = $derived(codexToolApprovalRows(view.snapshot));
  const disabled = $derived(view.saving || view.loading || !!view.error);

  $effect(() => {
    const hostId = serverId;
    return untrack(() => providerInstancesStore.watch(hostId));
  });

  function revoke(approvals: CodexToolApproval[]) {
    if (disabled || !view.snapshot) return;
    void providerInstancesStore.client(serverId).write({
      expectedRevision: view.snapshot.revision,
      change: { kind: "revokeCodexTools", approvals },
    });
  }
</script>

<SettingsSection {...settingsDefinitions["tools.codex-approvals"]} visible={!!rows.length || !!view.error || view.loading}>
  {#if view.error}
    <div class="flex items-center gap-2 py-3 text-workspace-chrome" role="alert">
      <span class="text-destructive">{view.error}</span>
      <Button variant="outline" size="sm" onclick={() => void providerInstancesStore.client(serverId).load()}>Retry</Button>
    </div>
  {:else if view.loading}
    <p class="py-3 text-workspace-chrome text-muted-foreground" role="status">Loading approvals…</p>
  {/if}
  {#each rows as row (row.key)}
    <SettingsRow label={row.approval.tool} description={row.description}>
      {#snippet control()}
        <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" {disabled}
          aria-label="Revoke {row.approval.tool} for {row.description}" onclick={() => revoke([row.approval])}>Revoke</Button>
      {/snippet}
    </SettingsRow>
  {/each}
  {#if rows.length > 1}
    <div class="flex justify-end py-3">
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" {disabled}
        onclick={() => revoke(rows.map((row) => row.approval))}>Revoke all {rows.length} approvals</Button>
    </div>
  {/if}
</SettingsSection>
