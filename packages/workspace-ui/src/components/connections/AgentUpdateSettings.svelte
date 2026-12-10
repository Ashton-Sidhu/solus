<script lang="ts">
  import { AGENT_AUTO_UPDATES_LABEL } from '@solus/client-core/provider-update-text';
  import { hostSettingsStore } from '../../contexts/app/host-settings.store.svelte';
  import { hostUpdatesStore } from '../../contexts/updates/host-updates.store.svelte';
  import { hosts } from '../../contexts/hosts/hosts.svelte';
  import { updatesLock } from '../settings/policy/managed-setting.svelte';
  import SettingsSection from '../settings/SettingsSection.svelte';
  import SettingsRow from '../settings/SettingsRow.svelte';
  import { Switch } from '../ui/switch';

  let { serverId }: { serverId: string } = $props();
  const config = $derived(hostSettingsStore.configFor(serverId));
  const error = $derived(hostSettingsStore.errorFor(serverId, 'agentAutoUpdates'));
  const status = $derived(hostUpdatesStore.hostUpdateFor(serverId));
  const managed = $derived(updatesLock(serverId));
  const mayEdit = $derived(hosts.get(serverId).me.may('host.admin'));
</script>

{#if config && status?.install !== 'cloud' && status?.providers.some((provider) => provider.installation)}
  <SettingsSection label="Agent updates">
    <SettingsRow label={AGENT_AUTO_UPDATES_LABEL} description="Active turns keep their version." {managed} disabled={!mayEdit}>
      {#snippet control()}
        <Switch checked={config.agentAutoUpdates ?? false} disabled={hostSettingsStore.isSaving(serverId, 'agentAutoUpdates') || !mayEdit} aria-label={AGENT_AUTO_UPDATES_LABEL} onCheckedChange={(enabled) => void hostSettingsStore.update(serverId, { agentAutoUpdates: enabled })} />
      {/snippet}
    </SettingsRow>
    {#if error}<p class="px-4 pb-3 text-workspace-chrome text-destructive" role="alert">{error}</p>{/if}
  </SettingsSection>
{/if}
