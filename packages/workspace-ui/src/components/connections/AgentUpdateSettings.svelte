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
  const settings = $derived(hostSettingsStore.states.get(serverId));
  const status = $derived(hostUpdatesStore.hostUpdateFor(serverId));
  const managed = $derived(updatesLock(serverId));
  const mayEdit = $derived(hosts.get(serverId).me.may('host.admin'));
</script>

{#if settings && status?.install !== 'cloud' && status?.providers.some((provider) => provider.installation)}
  <SettingsSection label="Agent updates">
    <SettingsRow label={AGENT_AUTO_UPDATES_LABEL} description="Active turns keep their version." {managed} disabled={!mayEdit}>
      {#snippet control()}
        <Switch checked={settings.agentAutoUpdates} disabled={settings.saving || !mayEdit} aria-label={AGENT_AUTO_UPDATES_LABEL} onCheckedChange={(enabled) => void hostSettingsStore.setAgentAutoUpdates(serverId, enabled)} />
      {/snippet}
    </SettingsRow>
    {#if settings.error}<p class="px-4 pb-3 text-workspace-chrome text-destructive" role="alert">{settings.error}</p>{/if}
  </SettingsSection>
{/if}
