<script lang="ts">
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { hosts } from '../../contexts/hosts/hosts.svelte';
  import type { ServerItem } from '../../contexts/connections/servers.store.svelte';
  import { modelProfilesStore } from '../../contexts/updates/model-profiles.store.svelte';
  import { modelProfilesLine, modelRefreshErrors } from './lib/model-profiles-line';
  import SettingsRow from './SettingsRow.svelte';
  import { Button } from '../ui/button';
  let { host }: { host: ServerItem } = $props();
  const status = $derived(modelProfilesStore.statusFor(host.id));
  const busy = $derived(modelProfilesStore.refreshing.has(host.id) || status?.checking === true);
  const error = $derived(modelProfilesStore.errors.get(host.id) ?? status?.error ?? null);
  const agentErrors = $derived(modelRefreshErrors(hosts.get(host.id).machineInfo?.agents));
</script>

{#if hosts.get(host.id)?.supports('modelProfiles')}
  <SettingsRow {...settingsDefinitions["providers.model-list"]} description={modelProfilesLine(status)} bodyVisible={!!error || agentErrors.length > 0}>
    {#snippet control()}
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={host.readiness !== 'ready' || busy} onclick={() => void modelProfilesStore.refresh(host.id)}>
        {busy ? 'Refreshing…' : 'Clear cache and refresh'}
      </Button>
    {/snippet}
    {#snippet body()}
      {#if error}<p class="text-workspace-chrome text-muted-foreground" aria-live="polite">{error}</p>{/if}
      {#each agentErrors as agentError (agentError)}
        <p class="text-workspace-chrome text-muted-foreground" role="status">{agentError}</p>
      {/each}
    {/snippet}
  </SettingsRow>
{/if}
