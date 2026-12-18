<script lang="ts">
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import { onMount } from "svelte";
  import { Plus, X } from "@lucide/svelte";
  import { accountStore, getWorkspaceContext, managedHostsStore, serversStore } from "../../contexts";
  import AddCloudMachine from "../fleet/AddCloudMachine.svelte";
  import CloudMachineActions from "../fleet/CloudMachineActions.svelte";
  import { activeCloudHostStartSteps } from "../onboarding/lib/cloud-compute";
  import { managedHostStateLabel } from "../servers/lib/managed-host";
  import { settingsSection } from "../settings/lib/settings-section-loaders";
  import { wordsMatch } from "../settings/lib/settings-search";
  import { accountSearchWords, organizationSearchWords, policySearchWords, servicesSearchWords, solusCloudSearchWords } from "../settings/lib/settings-search-data";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import SettingsSectionSkeleton from "../settings/SettingsSectionSkeleton.svelte";
  import StepRail from "../steps/StepRail.svelte";
  import { Button } from "../ui/button";
  import * as Tabs from "../ui/tabs";
  import * as Tooltip from "../ui/tooltip";
  import { connectionsNav } from "./connections-nav.svelte";

  type CloudSection = "account" | "cloud" | "organization" | "services" | "policy";

  let {
    section = "account",
    serverId = null,
    searchQuery = "",
  }: {
    section?: CloudSection;
    serverId?: string | null;
    searchQuery?: string;
  } = $props();

  const workspace = getWorkspaceContext();
  const account = $derived(accountStore.state);
  const isSignedIn = $derived(accountStore.isSignedIn);
  const isSigningIn = $derived(account.kind === "signing-in");
  let signInFailed = $state(false);
  const activeSection = $derived.by((): CloudSection => {
    const requested: CloudSection = (section === "organization" || section === "services") && !isSignedIn ? "cloud" : section;
    if (!searchQuery) return requested;
    if (requested === "account" && !wordsMatch(searchQuery, accountSearchWords) && wordsMatch(searchQuery, solusCloudSearchWords)) return "cloud";
    if (requested === "cloud" && !wordsMatch(searchQuery, solusCloudSearchWords)) {
      if (isSignedIn && wordsMatch(searchQuery, organizationSearchWords)) return "organization";
      if (isSignedIn && wordsMatch(searchQuery, servicesSearchWords)) return "services";
      if (wordsMatch(searchQuery, policySearchWords)) return "policy";
    }
    return requested;
  });
  const cloudHosts = $derived(serversStore.servers.filter((server) => server.uplink?.kind === "cloud"));
  let isCreatingCloudHost = $state(false);
  const showsCreateForm = $derived(isCreatingCloudHost || (isSignedIn && cloudHosts.length === 0));

  onMount(() => {
    if (isSignedIn) {
      void managedHostsStore.loadCatalog();
      void serversStore.refreshDirectory();
    }
  });

  async function signIn() {
    signInFailed = false;
    const ended = await accountStore.signIn();
    if (ended === "approved") {
      await Promise.all([managedHostsStore.loadCatalog(), serversStore.refreshDirectory()]);
    } else if (ended === "error") {
      signInFailed = true;
    }
  }

  function selectSection(next: string) {
    if (next === "account" || next === "cloud" || next === "organization" || next === "services" || next === "policy") {
      workspace.selectSettingsTab(next);
    }
  }

  function openHost(hostId: string) {
    workspace.selectSettingsTab("api-access");
    connectionsNav.open(hostId);
  }

  function handleCreated() {
    isCreatingCloudHost = false;
  }

  function hostStatus(host: (typeof cloudHosts)[number]): string {
    return managedHostStateLabel(host.uplink) ?? serversStore.readinessLabelFor(host.id);
  }

  function startStepsFor(host: (typeof cloudHosts)[number]) {
    const busyAction = managedHostsStore.busy?.serverId === host.id ? managedHostsStore.busy.action : null;
    return activeCloudHostStartSteps({
      host,
      isCreating: false,
      isStarting: busyAction === "start" || managedHostsStore.startingServerId === host.id,
      wasCreated: managedHostsStore.createdServerId === host.id,
      hasError: managedHostsStore.busy === null && !!managedHostsStore.error,
      connectLabel: "Connect this device",
    });
  }
</script>

{#snippet loading()}
  <div role="status" aria-label="Loading settings section" class="animate-in fade-in fill-mode-backwards duration-200 delay-150">
    <SettingsSectionSkeleton />
  </div>
{/snippet}

{#snippet loadError()}
  <p role="alert" class="text-workspace-chrome text-muted-foreground">Could not load this section. Reload Solus and try again.</p>
{/snippet}

<Tabs.Root value={activeSection} onValueChange={selectSection}>
  <Tabs.List variant="line" class="w-full justify-start gap-5 border-b border-border p-0 group-data-horizontal/tabs:h-auto">
    <Tabs.Trigger value="account" class="h-auto flex-none rounded-none px-0 pt-0 pb-2.5 text-workspace-chrome group-data-[orientation=horizontal]/tabs:after:bottom-[-1px] group-data-[orientation=horizontal]/tabs:after:h-px data-active:text-foreground">Account</Tabs.Trigger>
    <Tabs.Trigger value="cloud" class="h-auto flex-none rounded-none px-0 pt-0 pb-2.5 text-workspace-chrome group-data-[orientation=horizontal]/tabs:after:bottom-[-1px] group-data-[orientation=horizontal]/tabs:after:h-px data-active:text-foreground">Cloud hosts</Tabs.Trigger>
    {#if isSignedIn}
      <Tabs.Trigger value="organization" class="h-auto flex-none rounded-none px-0 pt-0 pb-2.5 text-workspace-chrome group-data-[orientation=horizontal]/tabs:after:bottom-[-1px] group-data-[orientation=horizontal]/tabs:after:h-px data-active:text-foreground">Organization</Tabs.Trigger>
      <Tabs.Trigger value="services" class="h-auto flex-none rounded-none px-0 pt-0 pb-2.5 text-workspace-chrome group-data-[orientation=horizontal]/tabs:after:bottom-[-1px] group-data-[orientation=horizontal]/tabs:after:h-px data-active:text-foreground">Services</Tabs.Trigger>
    {/if}
    <Tabs.Trigger value="policy" class="h-auto flex-none rounded-none px-0 pt-0 pb-2.5 text-workspace-chrome group-data-[orientation=horizontal]/tabs:after:bottom-[-1px] group-data-[orientation=horizontal]/tabs:after:h-px data-active:text-foreground">Policy</Tabs.Trigger>
  </Tabs.List>

  <Tabs.Content value="account" class="mt-5 flex flex-col gap-5">
    {#await settingsSection("account")}
      {@render loading()}
    {:then { default: SettingsTabAccount }}
      <SettingsTabAccount {searchQuery} />
    {:catch}
      {@render loadError()}
    {/await}
  </Tabs.Content>

  <Tabs.Content value="cloud" class="mt-5 flex flex-col gap-5">
    {#if !isSignedIn}
      <SettingsSection>
        <SettingsRow
          label={account.kind === "unavailable" ? "Account unavailable" : "Sign in to Solus Cloud"}
          description={account.kind === "unavailable"
            ? "The system keychain is unavailable, so an account cannot be stored on this computer."
            : accountStore.isAvailable
              ? "Create cloud hosts, manage organizations, and sync policies."
              : "Open Solus from your Solus Cloud account, or use the desktop app, to sign in."}
        >
          {#snippet control()}
            {#if accountStore.isAvailable && account.kind !== "unavailable"}
              <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={isSigningIn} onclick={() => void signIn()}>
                {isSigningIn ? "Waiting for the browser…" : "Sign in"}
              </Button>
            {/if}
          {/snippet}
        </SettingsRow>
        {#if signInFailed}
          <p class="px-4 pb-3 text-chrome-dense text-(--solus-status-error)" role="alert">Solus could not sign you in. Try again.</p>
        {/if}
      </SettingsSection>
    {:else}
      {#if isSignedIn}
        <SettingsSection label="Cloud hosts" description="Managed Linux machines that Solus runs for your organization.">
          {#snippet action()}
            {#if cloudHosts.length > 0}
              <Tooltip.Root>
                <Tooltip.Trigger>
                  {#snippet child({ props })}
                    <Button
                      {...props}
                      variant={isCreatingCloudHost ? "ghost" : "outline"}
                      size="icon-sm"
                      class="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                      aria-label={isCreatingCloudHost ? "Cancel new cloud host" : "New cloud host"}
                      onclick={() => (isCreatingCloudHost = !isCreatingCloudHost)}
                    >
                      {#if isCreatingCloudHost}<X size={14} />{:else}<Plus size={14} />{/if}
                    </Button>
                  {/snippet}
                </Tooltip.Trigger>
                <Tooltip.Content value={isCreatingCloudHost ? "Cancel" : "New cloud host"} />
              </Tooltip.Root>
            {/if}
          {/snippet}

          {#each hostDisplay.rows(cloudHosts, (host) => host.id) as host (host.id)}
            {@const hostStartSteps = startStepsFor(host)}
            <SettingsRow label={host.label} description={hostStatus(host)} bodyVisible={!!hostStartSteps}>
              {#snippet control()}
                <CloudMachineActions
                  serverId={host.id}
                  label={host.label}
                  hasManagedCompute={host.uplink?.hasManagedCompute === true}
                  managedState={host.uplink?.managedState}
                  onOpen={() => openHost(host.id)}
                />
              {/snippet}
              {#snippet body()}
                {#if hostStartSteps}
                  <StepRail steps={hostStartSteps} />
                {/if}
              {/snippet}
            </SettingsRow>
          {/each}

          {#if showsCreateForm}
            <div class="px-4 py-4">
              <AddCloudMachine autofocusName={isCreatingCloudHost} onCreated={handleCreated} />
            </div>
          {/if}
        </SettingsSection>
      {/if}

    {/if}
  </Tabs.Content>

  {#if isSignedIn}
    <Tabs.Content value="organization" class="mt-5 flex flex-col gap-5">
      {#await settingsSection("organization")}
        {@render loading()}
      {:then { default: SettingsTabOrganization }}
        <SettingsTabOrganization {searchQuery} />
      {:catch}
        {@render loadError()}
      {/await}
    </Tabs.Content>
    <Tabs.Content value="services" class="mt-5 flex flex-col gap-5">
      {#await settingsSection("services")}
        {@render loading()}
      {:then { default: SettingsTabServices }}
        <SettingsTabServices {searchQuery} />
      {:catch}
        {@render loadError()}
      {/await}
    </Tabs.Content>
  {/if}

  <Tabs.Content value="policy" class="mt-5 flex flex-col gap-5">
    {#await settingsSection("policy")}
      {@render loading()}
    {:then { default: PolicyPage }}
      <PolicyPage {searchQuery} {serverId} />
    {:catch}
      {@render loadError()}
    {/await}
  </Tabs.Content>
</Tabs.Root>
