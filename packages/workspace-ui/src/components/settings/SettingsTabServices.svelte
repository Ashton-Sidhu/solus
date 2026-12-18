<script lang="ts">
  import { untrack } from "svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { serviceInstallUrl, servicesConsoleUrl } from "@solus/client-core/service-installations";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { accountStore, serversStore } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import { servicesSearchWords } from "./lib/settings-search-data";
  import { wordsMatch } from "./lib/settings-search";
  import ServiceInstallationRow from "./services/ServiceInstallationRow.svelte";
  import { serviceInstallationsStore as store, type ServicesScope } from "./services/service-installations.store.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsSelect from "./SettingsSelect.svelte";

  let { searchQuery = "" }: { searchQuery?: string } = $props();

  const account = $derived(accountStore.state);
  const organizations = $derived(serversStore.organizations);
  const organizationId = $derived(
    organizations.find((entry) => entry.organizationId === store.selectedOrganizationId)?.organizationId ??
      organizations.find((entry) => entry.isActive)?.organizationId ??
      organizations[0]?.organizationId ??
      null,
  );
  const consoleUrl = $derived(account.kind === "signed-in" ? account.consoleUrl : null);
  const userId = $derived(account.kind === "signed-in" ? account.identity.sub : null);
  const scope = $derived<ServicesScope | null>(consoleUrl && userId && organizationId ? { consoleUrl, userId, organizationId } : null);
  const view = $derived(scope ? store.viewFor(scope) : undefined);

  $effect(() => {
    if (!scope) return;
    const next = scope;
    untrack(() => void store.load(next));
  });

  function selectOrganization(id: string) {
    store.selectedOrganizationId = id;
    requestInputFocus();
  }
</script>

<svelte:window onfocus={() => { if (scope) void store.load(scope); }} />

{#if wordsMatch(searchQuery, servicesSearchWords) || !searchQuery}
  {#if !consoleUrl}
    <p class="text-workspace-chrome text-muted-foreground" role="status">Sign in to Solus to see the services that work for you.</p>
  {:else if !scope}
    <p class="text-workspace-chrome text-muted-foreground" role="status">You are not a member of an organization. A service works in one organization.</p>
  {:else}
    <SettingsSection {...settingsDefinitions["services.section-installations"]}>
      {#snippet action()}
        <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void localApi.openExternal(servicesConsoleUrl(scope.consoleUrl, scope.organizationId))}>Install or register</Button>
      {/snippet}
      {#if organizations.length > 1}
        <SettingsRow label="Organization" description="Does not change the organization of this window.">
          {#snippet control()}
            <SettingsSelect
              options={organizations.map((entry) => ({ value: entry.organizationId, label: entry.name }))}
              value={scope.organizationId}
              onSelect={selectOrganization}
              ariaLabel="Organization"
            />
          {/snippet}
        </SettingsRow>
      {/if}
      {#if !view || view.status === "loading"}
        <p class="py-3.5 text-workspace-chrome text-muted-foreground" role="status">Loading the services…</p>
      {:else if view.status === "forbidden"}
        <p class="py-3.5 text-workspace-chrome text-muted-foreground" role="alert">You do not have access to this organization. It may be gone, or you may no longer be a member.</p>
      {:else if view.status === "signed-out"}
        <p class="py-3.5 text-workspace-chrome text-muted-foreground" role="alert">Sign in to Solus again to see the services.</p>
      {:else if view.status === "offline" || view.status === "error"}
        <div class="flex flex-wrap items-center gap-3 py-3.5 text-workspace-chrome" role="alert">
          <span class="text-destructive">{view.status === "offline" ? "Solus could not reach your account." : view.message}</span>
          <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void store.load(scope)}>Retry</Button>
        </div>
      {:else}
        {#each view.installations as installation (installation.id)}
          <ServiceInstallationRow
            {installation}
            {scope}
            onOpenInstall={() => void localApi.openExternal(serviceInstallUrl(scope.consoleUrl, installation.service.id))}
          />
        {:else}
          <p class="py-3.5 text-workspace-chrome text-muted-foreground">No service works here. Open the install link of a service, or install one in the Solus Cloud console.</p>
        {/each}
      {/if}
    </SettingsSection>
  {/if}
{/if}
