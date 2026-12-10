<script lang="ts">
  import { ChevronDown as ChevronIcon, Cloud as CloudIcon, Ellipsis as MoreIcon } from "@lucide/svelte";
  import { HOST_READINESS_ACTION_LABELS, hostReadinessCopy, isWaitingForHost } from "@solus/client-core/host-readiness";
  import { getSettingsContext, getWorkspaceContext, hostAvailabilityStore, hosts } from "../../contexts";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { connectionsNav } from "../connections/connections-nav.svelte";
  import { recordHomeOf } from "../../contexts/workspace/machine-references";
  import { hostInOrganization } from "@solus/client-core/known-host";
  import { solusApiId } from "@solus/contracts/uplink";
  import { hostHasManagedCompute, hostIsCloud } from "../servers/lib/managed-host";
  import ActionConfirm from "../ui/ActionConfirm.svelte";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { cloudCopyMessage, cloudCopyOffer, cloudMachineActionLabel, cloudMachineFor, cloudMoveDescription, type CloudMachine } from "./lib/cloud-copy-offer";
  import { runHostReadinessAction } from "./lib/host-readiness-action";

  let { tabId }: { tabId: string } = $props();

  const workspace = getWorkspaceContext();
  const settings = getSettingsContext();
  const session = $derived(workspace.sessionFor(tabId));
  const hasNoMachine = $derived(!!session && workspace.cloudTranscripts.hasNoMachine(session));
  const originServerId = $derived(session && hasNoMachine ? sessionListStore.cloud.machineFor(session.id) : null);
  const isOriginReady = $derived(!!originServerId && serversStore.readinessFor(originServerId).readiness === "ready");
  const serverId = $derived(session && !hasNoMachine ? runHost(session.run) : isOriginReady ? null : originServerId);
  const readiness = $derived(serverId ? serversStore.readinessFor(serverId) : null);
  const originHostId = $derived(session && hasNoMachine ? sessionListStore.cloud.machineHostId(session.id) : null);
  const found = $derived(originHostId ? hostAvailabilityStore.foundHost(originHostId) : null);
  const readyMachine = $derived.by(() => {
    if (originServerId && isOriginReady) return { id: originServerId, name: hosts.get(originServerId).name ?? "this machine" };
    const machine = hasNoMachine ? hosts.runOn : null;
    if (!machine || hostIsCloud(serversStore.hostFor(machine.id))) return null;
    if (serversStore.readinessFor(machine.id).readiness !== "ready" || hostAvailabilityStore.availabilityOf(machine.id) !== "connected") return null;
    return { id: machine.id, name: machine.name ?? "this machine" };
  });
  const cloudMachine = $derived.by(() => {
    if (!session) return null;
    const runServerId = hasNoMachine ? null : runHost(session.run);
    const candidates = serversStore.executionServers
      .filter((server) => server.id !== runServerId && hostIsCloud(serversStore.hostFor(server.id)))
      .map((server) => ({
        id: server.id,
        name: server.label,
        isReady: server.readiness === "ready",
        canStart: hostHasManagedCompute(server) && server.uplink?.managedState !== "deleting",
        organizations: serversStore.organizations
          .filter(({ organizationId }) => hostInOrganization(server.uplink, organizationId) && serversStore.savesSessionsToCloud(organizationId))
          .map(({ organizationId, name }) => ({
            id: organizationId,
            name,
            isReachable: serversStore.readinessFor(solusApiId(organizationId)).readiness === "ready",
          })),
      }));
    return cloudMachineFor(candidates, recordHomeOf(session) ? session.organizationId : null, serversStore.activeOrganizationId);
  });
  const offer = $derived(cloudCopyOffer(found, readyMachine, cloudMachine));
  const showsCopy = $derived(!!session && session.messages.length > 0);

  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });
  const hostCopy = $derived(
    serverId && readiness ? hostReadinessCopy(readiness, serversStore.hostFor(serverId)?.label ?? "This machine", now) : null,
  );
  const message = $derived(
    hostCopy
      ? [`${hostCopy.headline}.`, hostCopy.detail].filter(Boolean).join(" ")
      : cloudCopyMessage(offer),
  );

  let detailsOpen = $state(false);

  function toggleDetails() {
    detailsOpen = !detailsOpen;
    if (detailsOpen && serverId) serversStore.checkConnection(serverId);
  }

  function connectMachine() {
    workspace.showSettings("api-access", "click");
    connectionsNav.openAdd();
  }

  function connectFound(hostId: string) {
    settings.setPersonal("foundHostAnswers", { ...settings.personal.values.foundHostAnswers, [hostId]: "connect" });
    requestInputFocus({ tabId });
  }

  function continueOn(machineId: string) {
    workspace.runHosts.continueCloudCopy(tabId, machineId);
    requestInputFocus({ tabId });
  }

  let confirmsMove = $state(false);
  let moveTarget = $state<CloudMachine | null>(null);
  let isMoving = $state(false);
  let moveError = $state<string | null>(null);

  function chooseCloudMachine(machine: CloudMachine) {
    moveError = null;
    moveTarget = machine;
    if (machine.ownsSession) void moveTo(machine);
    else confirmsMove = true;
  }

  async function moveTo(machine: CloudMachine) {
    isMoving = true;
    try {
      await workspace.runHosts.moveCloudCopy(tabId, { serverId: machine.id, organizationId: machine.organizationId });
      requestInputFocus({ tabId });
    } catch (error) {
      moveError = error instanceof Error ? error.message : "Solus could not move this session. Try again.";
    } finally {
      isMoving = false;
    }
  }

  function openHostSettings() {
    if (!serverId) return;
    workspace.showSettings("api-access", "click");
    connectionsNav.open(serverId);
  }
</script>

<div
  class="flex max-h-[60vh] flex-col overflow-y-auto rounded-2xl bg-(--solus-input-pill-bg) py-2.5 pr-2.5 pl-4 shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border),0_12px_28px_-18px_rgb(0_0_0/40%)] dark:shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border)]"
  data-testid="cloud-copy-bar"
>
  <div class="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
    <CloudIcon size={16} class="shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
    <p class="m-0 min-w-48 flex-1 text-workspace-chrome text-pretty text-(--solus-text-secondary)" role="status" aria-live="polite">
      <span class="mr-1 font-medium text-(--solus-text-primary)">{showsCopy ? "Cloud copy" : "No machine"}</span>
      {message}
    </p>
    <div class="flex shrink-0 items-center gap-1">
      {#if serverId}
        <Button
          variant="ghost"
          size="sm"
          class="text-(--solus-text-secondary) pointer-coarse:min-h-11"
          aria-expanded={detailsOpen}
          aria-controls="host-details-{serverId}"
          onclick={toggleDetails}
        >
          Details
          <ChevronIcon class="transition-transform duration-150 motion-reduce:transition-none {detailsOpen ? 'rotate-180' : ''}" />
        </Button>
      {/if}
      {#if hostCopy}
        {#if serverId && readiness && hostCopy.action && !isWaitingForHost(readiness.readiness)}
          {@const action = hostCopy.action}
          <Button size="sm" class="pointer-coarse:min-h-11" onclick={() => runHostReadinessAction(serverId, action)}>
            {HOST_READINESS_ACTION_LABELS[action]}
          </Button>
        {/if}
      {:else if offer.kind === "connect"}
        <Button size="sm" class="max-w-64 pointer-coarse:min-h-11" onclick={() => connectFound(offer.hostId)}><span class="truncate">Connect {offer.name}</span></Button>
      {:else if offer.kind === "continue"}
        <Button size="sm" class="pointer-coarse:min-h-11" onclick={() => continueOn(offer.machine.id)}>Continue</Button>
      {:else if offer.kind === "move"}
        <Button size="sm" class="pointer-coarse:min-h-11" disabled={isMoving} onclick={() => chooseCloudMachine(offer.machine)}>
          {isMoving ? "Moving…" : cloudMachineActionLabel(offer.machine)}
        </Button>
      {:else if offer.kind === "not-shared"}
        <Button size="sm" class="pointer-coarse:min-h-11" onclick={() => void hostAvailabilityStore.checkFoundHosts()}>Check again</Button>
      {:else}
        <Button size="sm" class="pointer-coarse:min-h-11" onclick={connectMachine}>Connect a machine</Button>
      {/if}
      {#if (hasNoMachine && (serverId || offer.kind !== "add-machine")) || (serverId && cloudMachine)}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <Button {...props} variant="ghost" size="icon-sm" class="text-(--solus-text-secondary) pointer-coarse:size-11" aria-label="Other ways to continue">
                <MoreIcon />
              </Button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content side="top" align="end" sideOffset={6} class="w-[min(16rem,calc(100vw-2rem))]">
            {#if readyMachine && (serverId || offer.kind !== "continue")}
              <DropdownMenu.Item onSelect={() => continueOn(readyMachine.id)}><span class="min-w-0 truncate">Continue on {readyMachine.name}</span></DropdownMenu.Item>
            {/if}
            {#if cloudMachine && (serverId || offer.kind !== "move")}
              <DropdownMenu.Item disabled={isMoving} onSelect={() => chooseCloudMachine(cloudMachine)}>
                <span class="min-w-0 truncate">{cloudMachine.ownsSession ? "Continue on" : "Move to"} {cloudMachine.name}{cloudMachine.ownsSession ? "" : "…"}</span>
              </DropdownMenu.Item>
            {/if}
            <DropdownMenu.Item onSelect={connectMachine}>Connect another machine…</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {/if}
    </div>
  </div>
  {#if moveError}
    <p class="mt-2 text-workspace-chrome text-pretty text-(--solus-status-error)" role="alert">{moveError}</p>
  {/if}
  {#if detailsOpen && serverId}
    {#await import("./HostUnavailableDetails.svelte") then { default: HostUnavailableDetails }}
      <HostUnavailableDetails {serverId} {now} onOpenHostSettings={openHostSettings} />
    {:catch}
      <p class="mt-4 text-chrome-dense text-(--solus-text-secondary)">Solus could not load the details. Reload and try again.</p>
    {/await}
  {/if}
</div>

{#if moveTarget}
  {@const machine = moveTarget}
  <ActionConfirm
    bind:open={confirmsMove}
    title="Move this session to {machine.organizationName}?"
    description={cloudMoveDescription(machine)}
    confirmLabel={machine.isReady ? "Move and continue" : "Move and start"}
    onConfirm={() => void moveTo(machine)}
  />
{/if}
