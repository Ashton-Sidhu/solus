<script lang="ts">
  import { isServerUpdateActive } from '@solus/contracts/server-update';
  import { hosts } from '../../contexts/hosts/hosts.svelte';
  import type { ServerItem } from '../../contexts/connections/servers.store.svelte';
  import { serversStore } from '../../contexts/connections/servers.store.svelte';
  import { hostUpdatesStore } from '../../contexts/updates/host-updates.store.svelte';
  import { hostUpdater } from '../../contexts/updates/host-updater.svelte';
  import { updatesStore } from '../../contexts/updates/updates.store.svelte';
  import { hostOperationLine, hostUpdateLine } from './lib/host-update-rows';
  import { updateCommandFor, updateStatusLine } from '../settings/lib/update-status-text';
  import SettingsRow from '../settings/SettingsRow.svelte';
  import { updatesLock } from '../settings/policy/managed-setting.svelte';
  import { Button } from '../ui/button';
  import { serverUpdateProgress } from '@solus/client-core/server-update-steps';
  import ServerUpdateTimeline from './ServerUpdateTimeline.svelte';
  let { host }: { host: ServerItem } = $props();
  const status = $derived(hostUpdatesStore.hostUpdateFor(host.id));
  const operation = $derived(hostUpdatesStore.operations.get(host.id));
  const progress = $derived(serverUpdateProgress(operation, host.readiness === 'ready'));
  const updating = $derived(isServerUpdateActive(operation) || hostUpdater.isUpdating(host.id, 'solus'));
  const desktop = $derived(host.local && updatesStore.isAvailable);
  const command = $derived(desktop ? updateCommandFor(updatesStore.state) : null);
  // A policy with `updates.mode: "off"` on this host: its organization installs updates (plans/030 §6.8).
  const updatesManaged = $derived(updatesLock(host.id));
  const skew = $derived(serversStore.versionSkewNoticeFor(host.id));
  async function checkHost() {
    await Promise.allSettled([hostUpdatesStore.check(host.id), ...(desktop ? [updatesStore.check()] : [])]);
  }
  function runDesktopCommand() {
    if (command?.command === 'restart') updatesStore.restart();
    else if (command?.command === 'download') void updatesStore.download();
    else void updatesStore.check();
  }
</script>

<SettingsRow label="Solus version" description={hostUpdateLine(status)} bodyVisible managed={updatesManaged}>
  {#snippet control()}
    <div class="flex flex-wrap items-center justify-end gap-2">
    {#if status?.check.kind === 'available' && status.releaseUrl}
      <Button variant="ghost" size="sm" class="pointer-coarse:min-h-11" href={status.releaseUrl} target="_blank" rel="noreferrer">Release notes</Button>
    {/if}
    {#if hosts.get(host.id)?.supports('hostUpdates') && status?.install !== 'cloud'}
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={host.readiness !== 'ready' || updating || status?.check.kind === 'checking' || status?.providers.some((p) => p.check.kind === 'checking')} onclick={() => void checkHost()}>Check for updates</Button>
    {/if}
    {#if desktop && command && command.command !== 'check'}
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={runDesktopCommand}>{command.label}</Button>
    {/if}
    {#if !desktop && status?.serverUpdate?.supported}
      {#if operation?.phase === 'waiting'}
        <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={host.readiness !== 'ready' || hostUpdatesStore.updateRequests.has(host.id)} onclick={() => void hostUpdatesStore.cancelUpdate(host.id)}>Cancel update</Button>
      {:else if status.check.kind === 'available' || updating}
        <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={host.readiness !== 'ready' || updating} onclick={() => void hostUpdater.updateTarget(host.id, 'solus')}>{updating ? 'Updating…' : operation?.phase === 'failed' ? 'Retry update' : 'Update Solus'}</Button>
      {/if}
    {/if}
    </div>
  {/snippet}
  {#snippet body()}
    <div class="space-y-0.5 text-[13px] leading-[1.45] text-muted-foreground" aria-live="polite">
      {#if progress}<ServerUpdateTimeline {progress} />
      {:else if operation}<p>{hostOperationLine(operation)}</p>{/if}
      {#if desktop}<p>{updateStatusLine(updatesStore.state)}</p>{/if}
      {#if status?.check.kind === 'available' && !status.serverUpdate?.supported}<p>{status.serverUpdate?.reason ?? status.remediation}</p>{/if}
      {#if hostUpdatesStore.errors.get(host.id)}<p>{hostUpdatesStore.errors.get(host.id)}</p>{/if}
      {#if skew && status?.check.kind !== 'available'}<p>{skew.remediation}</p>{/if}
    </div>
  {/snippet}
</SettingsRow>
