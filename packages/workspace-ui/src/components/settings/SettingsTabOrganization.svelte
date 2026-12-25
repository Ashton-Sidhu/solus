<script lang="ts">
  import { untrack } from "svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { accountStore, getWorkspaceContext, serversStore } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { Switch } from "../ui/switch";
  import { consolePageUrl } from "../session/lib/account-menu";
  import { organizationSearchWords as searchWords } from "./lib/settings-search-data";
  import {
    changedHostRules,
    organizationConsoleUrl,
    INSIGHTS_VISIBILITY_CHOICES,
    ORGANIZATION_ROLE_LABELS,
    type OrganizationConsolePage,
  } from "./organization/lib/organization-settings";
  import { organizationSettingsStore as store } from "./organization/organization-settings.store.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsSelect from "./SettingsSelect.svelte";

  let { searchQuery = "" }: { searchQuery?: string } = $props();

  const session = getWorkspaceContext();
  const account = $derived(accountStore.state);
  const origin = $derived(account.kind === "signed-in" ? account.consoleUrl : null);
  const organizations = $derived(serversStore.organizations);
  const organizationId = $derived(
    organizations.find((entry) => entry.organizationId === store.selectedOrganizationId)?.organizationId ??
      organizations.find((entry) => entry.isActive)?.organizationId ??
      organizations[0]?.organizationId ??
      null,
  );
  const view = $derived(origin && organizationId ? store.viewFor(origin, organizationId) : undefined);
  const ready = $derived(view?.status === "ready" ? view : null);
  const administers = $derived(ready?.settings.administers ?? false);

  const matches = $derived(!searchQuery || searchWords.some((word) => word.includes(searchQuery.toLowerCase())));

  $effect(() => {
    if (!origin || !organizationId) return;
    untrack(() => void store.load(origin, organizationId));
  });

  let nameDraft = $state<string | null>(null);

  function openConsole(page: OrganizationConsolePage) {
    if (origin && organizationId) void localApi.openExternal(organizationConsoleUrl(origin, organizationId, page));
  }

  async function saveName() {
    if (!origin || !organizationId || nameDraft === null) return;
    if (await store.rename(origin, organizationId, nameDraft)) nameDraft = null;
  }

  async function saveRules(change: Parameters<typeof changedHostRules>[1]) {
    if (!origin || !organizationId || !ready) return false;
    return store.saveHostRules(origin, organizationId, changedHostRules(ready.settings.hostRules, change));
  }

  function selectOrganization(id: string) {
    store.selectedOrganizationId = id;
    nameDraft = null;
    requestInputFocus();
  }
</script>

{#if matches}
  {#if account.kind !== "signed-in"}
    <p class="text-workspace-chrome text-muted-foreground" role="status">Sign in to Solus to see your organizations.</p>
  {:else if organizations.length === 0}
    <SettingsSection {...settingsDefinitions["organization.section-organization"]}>
      <SettingsRow label="No organization" description="Create one or accept an invitation on Solus Cloud.">
        {#snippet control()}
          <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void localApi.openExternal(consolePageUrl(account.consoleUrl, "organizations"))}>Open Solus Cloud</Button>
        {/snippet}
      </SettingsRow>
    </SettingsSection>
  {:else}
    <SettingsSection
      {...settingsDefinitions["organization.section-organization"]}
      description={ready && !administers ? "Only an owner or an admin can change these settings." : undefined}
    >
      {#if organizations.length > 1}
        <SettingsRow label="Organization" description="Does not change the organization of this window.">
          {#snippet control()}
            <SettingsSelect
              options={organizations.map((entry) => ({ value: entry.organizationId, label: entry.name }))}
              value={organizationId ?? ""}
              onSelect={selectOrganization}
              ariaLabel="Organization"
            />
          {/snippet}
        </SettingsRow>
      {/if}
      {#if ready}
        <SettingsRow {...settingsDefinitions["organization.name"]}>
          {#snippet control()}
            {#if administers}
              <Input
                class="w-56"
                aria-label="Organization name"
                maxlength={80}
                dictation={false}
                disabled={ready.isSaving}
                value={nameDraft ?? ready.settings.name}
                oninput={(event) => (nameDraft = event.currentTarget.value)}
                onblur={() => void saveName()}
                onkeydown={(event) => { if (event.key === "Enter") void saveName(); }}
              />
            {:else}
              <span class="truncate text-foreground">{ready.settings.name}</span>
            {/if}
          {/snippet}
        </SettingsRow>
        <SettingsRow {...settingsDefinitions["organization.url"]}>
          {#snippet control()}
            <span class="font-mono text-xs text-(--solus-text-secondary)">{ready.settings.slug}</span>
          {/snippet}
        </SettingsRow>
        <SettingsRow {...settingsDefinitions["organization.role"]}>
          {#snippet control()}
            <span class="text-foreground">{ORGANIZATION_ROLE_LABELS[ready.settings.role]}</span>
          {/snippet}
        </SettingsRow>
      {/if}
    </SettingsSection>

    {#if !view || view.status === "loading"}
      <p class="text-workspace-chrome text-muted-foreground" role="status">Loading the organization…</p>
    {:else if view.status === "forbidden"}
      <p class="text-workspace-chrome text-muted-foreground" role="alert">You do not have access to this organization. It may be gone, or you may no longer be a member.</p>
    {:else if view.status === "signed-out"}
      <p class="text-workspace-chrome text-muted-foreground" role="alert">Sign in to Solus again to see this organization.</p>
    {:else if view.status === "offline" || view.status === "error"}
      <div class="flex items-center gap-3 text-workspace-chrome" role="alert">
        <span class="text-destructive">{view.status === "offline" ? "Solus could not reach your account." : view.message}</span>
        <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => origin && organizationId && void store.load(origin, organizationId)}>Retry</Button>
      </div>
    {:else if ready}
      {#if ready.saveError}
        <p class="text-workspace-chrome text-destructive" role="alert">{ready.saveError}</p>
      {/if}

      <SettingsSection label="{settingsDefinitions['organization.section-members'].label}{ready.members ? ` (${ready.members.length})` : ''}">
        {#snippet action()}
          {#if administers}
            <div class="flex items-center gap-2">
              <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => openConsole("invite")}>Invite people</Button>
              <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => openConsole("members")}>Manage</Button>
            </div>
          {/if}
        {/snippet}
        {#if !ready.members}
          <p class="px-4 py-3 text-workspace-chrome text-muted-foreground" role="alert">Solus could not read the members.</p>
        {/if}
        {#each ready.members ?? [] as person (person.userId)}
          <SettingsRow label={person.name || person.email || "Unnamed"} description={person.name ? person.email : undefined}>
            {#snippet control()}
              <span class="text-chrome-dense text-muted-foreground">{ORGANIZATION_ROLE_LABELS[person.role]}</span>
            {/snippet}
          </SettingsRow>
        {/each}
      </SettingsSection>

      <SettingsSection {...settingsDefinitions["organization.section-hosts"]}>
        <SettingsRow {...settingsDefinitions["organization.allow-cloud-hosts"]}>
          {#snippet control()}
            <Switch
              checked={ready.settings.hostRules.allowsCloudHosts}
              disabled={!administers || ready.isSaving}
              onCheckedChange={(next) => void saveRules({ allowsCloudHosts: next })}
              aria-label="Allow cloud hosts"
            />
          {/snippet}
        </SettingsRow>
      </SettingsSection>

      <SettingsSection label="Policy">
        <SettingsRow {...settingsDefinitions["organization.policy"]}>
          {#snippet control()}
            <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => session.showSettings("policy", "click")}>Open Policy</Button>
          {/snippet}
        </SettingsRow>
        <SettingsRow
          label="Insights"
          description="Owners and admins see every turn. Members see their own, and their teams' if allowed."
        >
          {#snippet control()}
            <SettingsSelect
              options={INSIGHTS_VISIBILITY_CHOICES}
              value={ready.settings.insightsVisibility}
              onSelect={(value) => origin && organizationId && void store.setInsightsVisibility(origin, organizationId, value)}
              ariaLabel="Which turns members see"
              disabled={!administers || ready.isSaving}
            />
            <Button
              variant="outline"
              size="sm"
              class="pointer-coarse:min-h-11"
              onclick={() => organizationId && session.openOrganizationInsights(organizationId)}>Open Insights</Button
            >
          {/snippet}
        </SettingsRow>
        <SettingsRow {...settingsDefinitions["organization.services"]}>
          {#snippet control()}
            <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => openConsole("services")}>Services</Button>
          {/snippet}
        </SettingsRow>
        {#if administers}
          <SettingsRow label="Audit log" description="Who changed what. In the Solus console.">
            {#snippet control()}
              <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => openConsole("audit")}>Audit log</Button>
            {/snippet}
          </SettingsRow>
        {/if}
      </SettingsSection>

      <SettingsSection label="Membership">
        <SettingsRow {...settingsDefinitions["organization.leave"]}>
          {#snippet control()}
            <Button variant="destructive" size="sm" class="pointer-coarse:min-h-11" onclick={() => openConsole("leave")}>Leave…</Button>
          {/snippet}
        </SettingsRow>
        {#if ready.settings.role === "owner"}
          <SettingsRow {...settingsDefinitions["organization.delete"]}>
            {#snippet control()}
              <Button variant="destructive" size="sm" class="pointer-coarse:min-h-11" onclick={() => openConsole("delete")}>Delete…</Button>
            {/snippet}
          </SettingsRow>
        {/if}
      </SettingsSection>
    {/if}
  {/if}
{/if}
