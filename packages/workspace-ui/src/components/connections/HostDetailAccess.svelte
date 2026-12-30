<script lang="ts">
  import { Check as CheckIcon, Copy as CopyIcon } from "@lucide/svelte";
  import { connectionsStore, hosts } from "../../contexts";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { Switch } from "../ui/switch";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import ForwardedHostRows from "./ForwardedHostRows.svelte";
  import ReachedMachinesSection from "./ReachedMachinesSection.svelte";
  import { forwardedHostsStore } from "./forwarded-hosts.store.svelte";
  import { hostLock } from "../settings/policy/managed-setting.svelte";
  import type { RemoteAccessMode } from "@solus/contracts/host-api";
  import { REMOTE_ACCESS_OPTIONS } from "./lib/remote-access-options";
  import { tailscaleServePreview, tailscaleServeStateText } from './lib/tailscale-serve';

  interface Props {
    serverId: string;
    hasPairing: boolean;
    canChangeNetwork: boolean;
  }

  let { serverId, hasPairing, canChangeNetwork }: Props = $props();

  const connections = connectionsStore;
  const remoteAccessLock = $derived(hostLock(serverId, "remoteAccess"));
  const trustLocalNetworkLock = $derived(hostLock(serverId, "trustLocalNetwork"));
  let addressCopied = $state(false);
  let servePort = $state(443);

  const info = $derived(hosts.get(serverId).serverInfoRecord);
  $effect(() => { if (info?.tailscaleServe) servePort = info.tailscaleServe.port; });
  const servePreview = $derived(tailscaleServePreview(info?.tailscaleServe?.url ?? null, servePort));
  $effect(() => forwardedHostsStore.watch(serverId));
  const forwarded = $derived(forwardedHostsStore.hostsFor(serverId));
  const isLocalOnly = $derived(info?.remoteAccess === "off");
  const isServeDenied = $derived(isLocalOnly && remoteAccessLock !== undefined);
  const listenerReach = $derived(info?.allowLan ? "reachable on your network" : info?.tailscaleServe?.state === "active" ? "this computer and your tailnet" : "this computer only");
  const networkDescription = $derived(
    info
      ? `Listening on ${info.host}:${info.port} · ${listenerReach}${canChangeNetwork ? "" : ". Change these from the host itself or from a paired device."}`
      : "Reading this host…",
  );

  const reachableAddress = $derived.by(() => {
    const endpoint =
      connections.endpoints.find((candidate) => candidate.kind !== "loopback") ??
      connections.endpoints[0];
    return endpoint ? `http://${endpoint.host}:${endpoint.port}` : "";
  });

  async function changeRemoteAccess(remoteAccess: RemoteAccessMode) {
    if (!info || connections.refreshing || connections.remoteAccessUpdating) return;
    await connections.setRemoteAccess(serverId, remoteAccess);
  }

  async function toggleTrustLocalNetwork() {
    if (!info || connections.refreshing || connections.trustLocalNetworkUpdating) return;
    await connections.setTrustLocalNetwork(serverId, !info.trustLocalNetwork);
  }

  async function toggleTailscaleServe() {
    if (!info?.tailscaleServe) return;
    const enabled = !info.tailscaleServe.enabled;
    if (!enabled && !window.confirm('Turn off Tailscale HTTPS for this host?')) return;
    await connections.setTailscaleServe(serverId, enabled, servePort);
  }

  function copyAddress() {
    void navigator.clipboard.writeText(reachableAddress);
    addressCopied = true;
    setTimeout(() => (addressCopied = false), 1500);
  }
</script>

{#if hasPairing}
  <SettingsSection label="Network" description={networkDescription}>
    <SettingsRow
      label="Remote access"
      description="Which devices can reach this host. Remote devices must pair first."
      visible={info?.remoteAccess !== 'off'}
      managed={remoteAccessLock}
    >
      {#snippet control()}
        <SettingsSelect
          options={REMOTE_ACCESS_OPTIONS}
          value={info?.remoteAccess ?? 'private'}
          onSelect={changeRemoteAccess}
          disabled={!canChangeNetwork || connections.refreshing || connections.remoteAccessUpdating}
          ariaLabel="Remote access"
        />
      {/snippet}
    </SettingsRow>
    {#if connections.remoteAccessError}
      <p role="alert" class="text-workspace-chrome text-(--solus-status-error)">{connections.remoteAccessError}</p>
    {/if}
    {#if info?.remoteAccess === 'private'}
      <p class="text-workspace-chrome text-(--solus-text-secondary)">Only devices on your local network or tailnet can connect.</p>
    {/if}
    {#if info?.cloudWithoutTailnet}
      <p class="text-workspace-chrome text-(--solus-text-secondary)">This host is on a cloud network. Install Tailscale on it, or use the Solus tunnel, to reach it from other devices.</p>
    {/if}

    <SettingsRow label="Tailscale HTTPS" description={isLocalOnly && !isServeDenied ? "Use a secure tailnet address for this host. Your local network cannot reach it." : "Use a secure tailnet address for this host."} managed={isServeDenied ? remoteAccessLock : undefined}>
      {#snippet control()}
        <Switch checked={!isServeDenied && (info?.tailscaleServe?.enabled ?? false)} onclick={toggleTailscaleServe}
          disabled={!canChangeNetwork || isServeDenied || connections.refreshing || connections.tailscaleServeUpdating}
          size="default" aria-label="Tailscale HTTPS" />
      {/snippet}
      {#snippet body()}
        <div class="flex flex-col gap-2">
          <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <label for="tailscale-port-{serverId}" class="text-chrome-dense text-(--solus-text-secondary)">HTTPS port</label>
            <Input id="tailscale-port-{serverId}" type="number" min="1" max="65535" bind:value={servePort}
              disabled={!canChangeNetwork || connections.tailscaleServeUpdating || info?.tailscaleServe?.enabled}
              dictation={false}
              class="h-8 w-24 text-workspace-chrome tabular-nums" />
            {#if servePreview}
              <code class="min-w-0 truncate font-mono text-chrome-dense text-(--solus-text-tertiary)">{servePreview}</code>
            {/if}
          </div>
          {#if info?.tailscaleServe?.enabled && !isServeDenied}
            <p class="text-chrome-dense text-(--solus-text-secondary)">Tailscale HTTPS: {tailscaleServeStateText(info.tailscaleServe.state)}.</p>
          {/if}
          {#if info?.tailscaleServe?.funnel}
            <div class="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="funnel-public-note">
              <p class="min-w-48 flex-1 text-chrome-dense text-pretty text-(--solus-text-secondary)"><span class="font-medium text-(--solus-text-primary)">Public on the internet.</span> Tailscale Funnel is on, so anyone can reach this address. They must sign in or pair. Cloud apps that use this address stop when you turn it off.</p>
              <Button variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" disabled={!canChangeNetwork || connections.appTailscaleBusyServerId !== null} onclick={() => void connections.setAppTailscaleFunnel(serverId, false)}>
                {connections.appTailscaleBusyServerId === serverId ? "Turning off…" : "Turn off Funnel"}
              </Button>
            </div>
            {#if connections.appTailscaleErrorFor(serverId)}
              <p role="alert" class="text-chrome-dense text-(--solus-status-error)">{connections.appTailscaleErrorFor(serverId)}</p>
            {/if}
          {/if}
          {#if info?.tailscaleServe?.error || connections.tailscaleServeError}
            <p role="alert" class="text-chrome-dense text-(--solus-status-error)">{connections.tailscaleServeError ?? info?.tailscaleServe?.error}</p>
          {/if}
        </div>
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label="Trust my local network"
      description="Devices on your network connect without a pairing code. Use only on a network you control."
      visible={info?.remoteAccess !== 'off'}
      managed={trustLocalNetworkLock}
    >
      {#snippet control()}
        <Switch
          checked={info?.trustLocalNetwork ?? false}
          onclick={toggleTrustLocalNetwork}
          disabled={!canChangeNetwork || connections.refreshing || connections.trustLocalNetworkUpdating}
          size="default"
          aria-label="Trust my local network"
        />
      {/snippet}
    </SettingsRow>

    <SettingsRow
      label="Network address"
      description={reachableAddress}
      visible={info?.remoteAccess !== 'off' && !!reachableAddress}
    >
      {#snippet control()}
        <Button
          variant="ghost"
          size="icon-sm"
          onclick={copyAddress}
          class="text-muted-foreground pointer-coarse:tap-area"
          aria-label="Copy network address"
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
{/if}

<SettingsSection
  label="Machines over SSH"
  description="Machines this host reaches over SSH or in WSL. Your other machines can use them too."
  visible={!!forwarded}
>
  {#key serverId}
    <ForwardedHostRows {serverId} />
  {/key}
</SettingsSection>

{#if hasPairing && canChangeNetwork}
  {#key serverId}<ReachedMachinesSection {serverId} />{/key}
{/if}
