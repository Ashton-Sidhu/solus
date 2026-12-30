<script lang="ts">
  import { untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { hostAccessRefusal, hostChangeQuestion, hostsToChange, type HostAccessSetting, type HostAccessValues, type HostChangeQuestion } from "@solus/client-core/host-access-changes";
  import type { RemoteAccessMode } from "@solus/contracts/host-api";
  import { bulkHostAccessStore, hostAvailabilityStore, serversStore } from "../../contexts";
  import type { BulkHost } from "../../contexts/connections/bulk-host-access.store.svelte";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import ActionConfirm from "../ui/ActionConfirm.svelte";
  import { Button } from "../ui/button";
  import { Checkbox } from "../ui/checkbox";
  import { Switch } from "../ui/switch";
  import HostRowContent from "../servers/HostRowContent.svelte";
  import { hostRowForId } from "../servers/lib/host-row";
  import { settingsHost } from "../settings/lib/settings-host.svelte";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import { hostPlace } from "../settings/lib/setting-places";
  import BulkAccessRow from "./BulkAccessRow.svelte";
  import { availabilityOptions } from "./lib/host-availability-text";
  import { REMOTE_ACCESS_OPTIONS } from "./lib/remote-access-options";

  let { hosts }: { hosts: BulkHost[] } = $props();

  const unchecked = new SvelteSet<string>();
  const rows = $derived(hostDisplay.rows(hosts, (host) => host.serverId).map(({ serverId }) => {
    const host = { serverId, label: hostPlace(serverId) };
    return { host, refusal: hostAccessRefusal(bulkHostAccessStore.readingOf(host)) };
  }));
  const checkedHosts = $derived(rows.map((row) => row.host).filter((host) => !unchecked.has(host.serverId)));
  const targets = $derived(rows.filter((row) => !row.refusal && !unchecked.has(row.host.serverId)).map((row) => row.host));

  $effect(() => untrack(() => bulkHostAccessStore.refresh(hosts)));

  let isConfirming = $state(false);
  let asker: HTMLElement | null = null;
  let confirmation = $state<{ question: HostChangeQuestion; confirm: () => void } | null>(null);

  function request<Setting extends HostAccessSetting>(setting: Setting, next: HostAccessValues[Setting]) {
    const requested = targets;
    const changedIds = new Set(hostsToChange(bulkHostAccessStore.entriesFor(requested, setting), next).map((entry) => entry.hostId));
    const question = hostChangeQuestion(setting, next, requested.filter((host) => changedIds.has(host.serverId)).map((host) => bulkHostAccessStore.readingOf(host)));
    const change = () => void bulkHostAccessStore.change(requested, setting, next);
    if (!question) return change();
    confirmation = { question, confirm: change };
    asker = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    isConfirming = true;
  }

  function toggleHost(serverId: string, isChecked: boolean) {
    if (isChecked) unchecked.delete(serverId);
    else unchecked.add(serverId);
  }

  function hostDetail(serverId: string): string {
    const availability = hostAvailabilityStore.availabilityOf(serverId);
    return AVAILABILITY_OPTIONS.find((option) => option.value === availability)?.label ?? "Reading this host…";
  }

  const AVAILABILITY_OPTIONS = availabilityOptions(true);
  const onOrOff = (isOn: boolean) => (isOn ? "On" : "Off");
  const remoteAccessLabel = (mode: RemoteAccessMode) => REMOTE_ACCESS_OPTIONS.find((option) => option.value === mode)?.label ?? "Off";
</script>

{#snippet bulkSwitch(setting: "addressSharing" | "tailscaleHttps" | "trustLocalNetwork", label: string, description: string)}
  <BulkAccessRow {label} {description} {setting} {checkedHosts} {targets} describe={onOrOff} onApply={(next) => request(setting, next)}>
    {#snippet control({ value, isDisabled, isMixed })}
      <Switch bind:checked={() => !isMixed && value === true, (next) => request(setting, next)} disabled={isDisabled} size="default" aria-label={label} />
    {/snippet}
  </BulkAccessRow>
{/snippet}

<SettingsSection label="Hosts" description="Changes here apply to the hosts you check. Open one for its apps, devices, and pairing.">
  {#each rows as { host, refusal } (host.serverId)}
    <div class="flex min-w-0 items-center gap-3 py-2.5" data-testid="bulk-host">
      <Checkbox
        checked={!refusal && !unchecked.has(host.serverId)}
        disabled={!!refusal || bulkHostAccessStore.isChanging}
        onCheckedChange={(isChecked) => toggleHost(host.serverId, isChecked)}
        aria-label="Change {host.label}"
      />
      <span class="flex min-w-0 flex-1 items-center gap-2 text-workspace-chrome">
        <HostRowContent row={{ ...hostRowForId(host.serverId, host.label, serversStore), reason: null, detail: refusal ?? hostDetail(host.serverId) }} />
      </span>
      <Button variant="ghost" size="sm" class="shrink-0 text-muted-foreground pointer-coarse:min-h-11" aria-label="Open {host.label}" onclick={() => settingsHost.pick(host.serverId)}>Open</Button>
    </div>
  {/each}
</SettingsSection>

{#if targets.length === 0}
  <p class="text-workspace-chrome text-muted-foreground">Check at least one connected host to change its access.</p>
{:else}
  <SettingsSection label="Availability" description="Who can use these hosts, and if they sync.">
    <BulkAccessRow
      label="These hosts are"
      description="Reachable hosts stay on your network or tailnet. Connected hosts also sync to Solus Cloud. Set Local only on one host at a time."
      setting="availability"
      {checkedHosts}
      {targets}
      describe={(availability) => AVAILABILITY_OPTIONS.find((option) => option.value === availability)?.label ?? availability}
      mayApply={(availability) => availability !== "local-only"}
      onApply={(next) => request("availability", next)}
    >
      {#snippet control({ value, isMixed, isDisabled })}
        <SettingsSelect
          options={availabilityOptions(!isMixed && value === "local-only")}
          value={isMixed ? undefined : value}
          placeholder="Choose…"
          onSelect={(next) => request("availability", next)}
          disabled={isDisabled}
          ariaLabel="Availability"
        />
      {/snippet}
    </BulkAccessRow>
    {@render bulkSwitch("addressSharing", "Share their addresses", "Your signed-in devices find these hosts at their own secure addresses.")}
  </SettingsSection>

  <SettingsSection label="Network" description="How other devices reach these hosts.">
    <BulkAccessRow
      label="Remote access"
      description="Which devices can reach these hosts. Remote devices must pair first."
      setting="remoteAccess"
      {checkedHosts}
      {targets}
      describe={remoteAccessLabel}
      onApply={(next) => request("remoteAccess", next)}
    >
      {#snippet control({ value, isMixed, isDisabled })}
        <SettingsSelect
          options={REMOTE_ACCESS_OPTIONS}
          value={isMixed ? undefined : value}
          placeholder={isMixed ? "Choose…" : "Off"}
          onSelect={(next) => request("remoteAccess", next)}
          disabled={isDisabled}
          ariaLabel="Remote access"
        />
      {/snippet}
    </BulkAccessRow>
    {@render bulkSwitch("tailscaleHttps", "Tailscale HTTPS", "Use a secure tailnet address for each host. Each host keeps its own port.")}
    {@render bulkSwitch("trustLocalNetwork", "Trust my local network", "Devices on your network connect without a pairing code. Use only on a network you control.")}
  </SettingsSection>
{/if}

{#if confirmation}
  <ActionConfirm
    bind:open={isConfirming}
    isOverModal
    onClosed={() => asker?.focus()}
    title={confirmation.question.title}
    description={confirmation.question.description}
    confirmLabel={confirmation.question.confirmLabel}
    onConfirm={confirmation.confirm}
  />
{/if}
