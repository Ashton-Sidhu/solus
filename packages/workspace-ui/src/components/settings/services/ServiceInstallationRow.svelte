<script lang="ts">
  import { PERMISSION_MODE_LABELS } from "@solus/contracts/policy";
  import { CALLBACK_FAILS_TEXT, serviceLimitsText, serviceNamesText, serviceReachText, type ServiceInstallation } from "@solus/contracts/services";
  import { exactTime, timeAgo } from "./lib/service-time";
  import { Button } from "../../ui/button";
  import McpConfirmPopover from "../McpConfirmPopover.svelte";
  import ServiceLastRuns from "./ServiceLastRuns.svelte";
  import ServiceLimitsForm from "./ServiceLimitsForm.svelte";
  import { serviceInstallationsStore as store, type ServicesScope } from "./service-installations.store.svelte";

  interface Props {
    installation: ServiceInstallation;
    scope: ServicesScope;
    onOpenInstall: () => void;
  }
  let { installation, scope, onOpenInstall }: Props = $props();

  let isEditing = $state(false);
  let showsRuns = $state(false);
  let isConfirming = $state(false);
  let revokeError = $state("");
  let revokeButtonEl = $state<HTMLElement | null>(null);

  const { callbackFailingSince } = $derived(installation.service);
  const isBusy = $derived(store.busyInstallationId !== null);
  const sponsor = $derived(installation.isSponsor ? "you" : installation.sponsor.name);
  const facts = $derived([
    { label: "Projects", value: serviceNamesText(installation.projects.map(({ name }) => name)) },
    { label: "Hosts", value: serviceNamesText(installation.hosts.map(({ label }) => label)) },
    { label: "Limits", value: serviceLimitsText(installation.limits) },
    { label: "Highest mode", value: PERMISSION_MODE_LABELS[installation.maxPermissionMode] },
    { label: "Trace", value: installation.canReadTrace ? "The service can read it" : "Not readable for the service" },
  ]);

  async function revoke() {
    revokeError = (await store.revoke(scope, installation.id)) ?? "";
    if (!revokeError) isConfirming = false;
  }
</script>

<div class="flex flex-col gap-3 px-4 py-3.5 group-data-settings-sheet/sheet:px-0" data-testid="service-installation">
  <div class="flex flex-wrap items-start justify-between gap-3">
    <div class="flex min-w-0 flex-1 basis-56 flex-col gap-1">
      <h3 class="text-sm font-medium tracking-[-0.005em] break-words text-foreground">{installation.service.name}</h3>
      <p class="text-pretty text-[13px] leading-[1.45] text-(--solus-text-secondary)">
        From {installation.service.organizationName}. Works for {sponsor}: {serviceReachText(installation)}.
      </p>
      {#if callbackFailingSince}
        <p class="text-pretty text-[13px] leading-[1.45] text-destructive">
          {CALLBACK_FAILS_TEXT}. The failure started <time datetime={callbackFailingSince} title={exactTime(callbackFailingSince)}>{timeAgo(callbackFailingSince)}</time>.
        </p>
      {/if}
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" aria-expanded={showsRuns} onclick={() => (showsRuns = !showsRuns)}>Last runs</Button>
      {#if installation.isSponsor}
        <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" aria-expanded={isEditing} disabled={isBusy} onclick={() => (isEditing = !isEditing)}>Limits</Button>
        <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={onOpenInstall}>Projects and hosts</Button>
      {/if}
      <Button bind:ref={revokeButtonEl} variant="destructive" size="sm" class="pointer-coarse:min-h-11" disabled={isBusy} onclick={() => (isConfirming = true)}>Revoke</Button>
    </div>
  </div>

  {#if isEditing && installation.isSponsor}
    <ServiceLimitsForm {installation} {scope} onClose={() => (isEditing = false)} />
  {:else}
    <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px] leading-[1.45]">
      {#each facts as { label, value } (label)}
        <dt class="text-muted-foreground">{label}</dt>
        <dd class="break-words text-foreground">{value}</dd>
      {/each}
    </dl>
  {/if}

  {#if showsRuns}
    <ServiceLastRuns installationId={installation.id} {scope} />
  {/if}
</div>

<McpConfirmPopover
  bind:open={isConfirming}
  anchor={revokeButtonEl}
  title="Revoke {installation.service.name}?"
  text="The service cannot start or read work for {sponsor} any more. The sessions that it made stay."
  action="Revoke"
  busyAction="Revoking…"
  {isBusy}
  error={revokeError}
  onConfirm={() => void revoke()}
/>
