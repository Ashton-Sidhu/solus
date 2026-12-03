<script lang="ts">
  import { Plus } from "@lucide/svelte";
  import { onMount } from "svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES } from "@solus/contracts/uplink";
  import { accountStore, managedHostsStore, serversStore } from "../../contexts";
  import { consolePageUrl } from "../session/lib/account-menu";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import { connectionsNav } from "../connections/connections-nav.svelte";
  import { generateMachineName } from "@solus/contracts/machine-name";
  import { activeCloudHostStartSteps, defaultSize, newCloudHostRequest } from "../onboarding/lib/cloud-compute";
  import StepRail from "../steps/StepRail.svelte";
  import { Button } from "../ui/button";
  import * as Tooltip from "../ui/tooltip";
  import CloudMachineFields from "./CloudMachineFields.svelte";

  /** "Create a cloud machine": a name and a size from the account's catalog.
   *  It opens the new host's page when the directory lists it. A cloud machine
   *  belongs to an organization, so a person who is signed out signs in here, and
   *  a person with several organizations chooses one here. */
  interface Props {
    autofocusName?: boolean;
    onCreated?: (serverId: string) => void;
  }

  let { autofocusName = true, onCreated }: Props = $props();

  let defaultName = $state(generateMachineName({ avoid: serversStore.servers.map((server) => server.label) }));
  let name = $state("");
  let sizeId = $state<string | null>(null);
  let idleTimeoutMinutes = $state<number>(DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES);

  const catalog = $derived(managedHostsStore.catalog ?? undefined);
  const size = $derived(catalog?.sizes.find((entry) => entry.id === sizeId) ?? defaultSize(catalog));
  const request = $derived(newCloudHostRequest({ name, size, idleTimeoutMinutes }, { defaultName }));
  const isCreating = $derived(managedHostsStore.busy?.action === "create");
  const creatingSteps = $derived(
    isCreating
      ? activeCloudHostStartSteps({
          host: null,
          isCreating: true,
          isStarting: false,
          wasCreated: true,
          hasError: false,
          connectLabel: "Connect this device",
        })
      : null,
  );

  const account = $derived(accountStore.state);
  const isSigningIn = $derived(account.kind === "signing-in");
  let signInFailed = $state(false);

  onMount(() => void managedHostsStore.loadCatalog());

  async function signIn() {
    signInFailed = false;
    const ended = await accountStore.signIn();
    // The organizations come with the account: read them again so the form opens.
    if (ended === "approved") await Promise.all([managedHostsStore.loadCatalog(), serversStore.refreshDirectory()]);
    else if (ended === "error") signInFailed = true;
  }

  async function create() {
    if (!request.ok || isCreating) return;
    const serverId = await managedHostsStore.create({ label: request.label, spec: request.spec });
    if (serverId) {
      name = "";
      defaultName = generateMachineName({ avoid: serversStore.servers.map((server) => server.label) });
      if (onCreated) onCreated(serverId);
      else connectionsNav.open(serverId);
    }
  }
</script>

{#if account.kind !== "signed-in"}
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="min-w-0 flex-1 basis-60 text-[0.8125rem] text-pretty text-(--solus-text-secondary)">
      {accountStore.isAvailable
        ? "A cloud machine belongs to an organization. Sign in to Solus to create one."
        : "A cloud machine belongs to an organization. Open Solus from your Solus Cloud account, or use the desktop app, to create one."}
    </p>
    {#if accountStore.isAvailable}
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={isSigningIn} onclick={() => void signIn()}>{isSigningIn ? "Waiting for the browser…" : "Sign in"}</Button>
    {/if}
  </div>
  {#if signInFailed}<p class="mt-2 text-chrome-dense text-(--solus-status-error)" role="alert">Solus could not sign you in. Try again.</p>{/if}
{:else if serversStore.organizations.length === 0 && managedHostsStore.organizationId === null}
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="min-w-0 flex-1 basis-60 text-[0.8125rem] text-pretty text-(--solus-text-secondary)">
      A cloud machine belongs to an organization. Create or join one on Solus Cloud, then come back here.
    </p>
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void localApi.openExternal(consolePageUrl(account.consoleUrl, "organizations"))}>Open Solus Cloud</Button>
  </div>
{:else if !managedHostsStore.canCreate}
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="min-w-0 flex-1 basis-60 text-[0.8125rem] text-pretty text-(--solus-text-secondary)">Choose the organization that the machine is for.</p>
    <SettingsSelect
      options={serversStore.organizations.map((entry) => ({ value: entry.organizationId, label: entry.name }))}
      value={managedHostsStore.organizationId ?? ""}
      onSelect={(organizationId) => serversStore.selectOrganization(organizationId)}
      ariaLabel="Organization"
    />
  </div>
{:else if creatingSteps}
  <div class="flex flex-col gap-3">
    <StepRail steps={creatingSteps} />
    <p class="text-chrome-dense text-muted-foreground">It is ready in about a minute. A stopped machine costs only its disk.</p>
  </div>
{:else}
  <form class="flex flex-col gap-4" onsubmit={(event) => { event.preventDefault(); void create(); }}>
    <CloudMachineFields
      {catalog}
      bind:name
      bind:sizeId
      bind:idleTimeoutMinutes
      {autofocusName}
      namePlaceholder={defaultName}
    />
    {#if !request.ok}<p class="text-chrome-dense text-(--solus-status-error)" role="alert">{request.error}</p>{/if}
    {#if managedHostsStore.error && !isCreating}<p class="text-chrome-dense text-(--solus-status-error)" role="alert">{managedHostsStore.error}</p>{/if}
    <div class="flex items-center justify-between gap-3">
      <p class="text-chrome-dense text-muted-foreground">It is ready in about a minute. A stopped machine costs only its disk.</p>
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              type="submit"
              size="icon-sm"
              class="shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              disabled={!request.ok || isCreating}
              aria-label="Create cloud machine"
            >
              <Plus size={15} />
            </Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content value="Create cloud machine" />
      </Tooltip.Root>
    </div>
  </form>
{/if}
