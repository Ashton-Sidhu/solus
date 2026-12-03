<script lang="ts">
  /**
   * Where your agents run, step 1 of the cloud flow (one-page-onboarding
   * decision 5). With hosts the account can use now: a list by group, with a
   * search and "Show n more". With none: the organization's cloud host, sized.
   * Under either, "Install Solus on it" opens Add a computer (decision 11).
   */
  import { Search as SearchIcon } from "@lucide/svelte";
  import { MANAGED_HOST_IDLE_TIMEOUT_OPTIONS, formatManagedHostIdleTimeout } from "@solus/contracts/uplink";
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { serversStore } from "../../contexts";
  import * as Select from "../ui/select";
  import AddComputer from "./AddComputer.svelte";
  import HostChoiceRow from "./HostChoiceRow.svelte";
  import { cloudOnboardingStore as cloud } from "./cloud-onboarding.store.svelte";
  import {
    SHOWN_HOSTS_PER_GROUP,
    defaultSize,
    hostChoiceDetail,
    hostStateOf,
    sizeSummary,
    usableHostGroups,
  } from "./lib/cloud-compute";
  import { handleRadioGroupKeydown } from "./lib/radio-keys";
  import { onboardingStore as store } from "./onboarding.store.svelte";

  let query = $state("");
  const expandedGroups = new SvelteSet<string>();
  let list = $state<HTMLDivElement | null>(null);

  const allGroups = $derived(usableHostGroups(cloud.choices));
  const hostCount = $derived(allGroups.reduce((count, group) => count + group.hosts.length, 0));
  const groups = $derived(usableHostGroups(cloud.choices, query));
  const shownGroups = $derived(
    groups.map((group) => ({
      ...group,
      shown: expandedGroups.has(group.id) || query ? group.hosts : group.hosts.slice(0, SHOWN_HOSTS_PER_GROUP),
    })),
  );
  const shownIds = $derived(shownGroups.flatMap((group) => group.shown.map((host) => host.id)));
  const hasVisibleChosen = $derived(!!cloud.chosenServerId && shownIds.includes(cloud.chosenServerId));
  const catalog = $derived(cloud.managedHostCatalog);
  const sizes = $derived(catalog?.sizes ?? []);
  const size = $derived(sizes.find((entry) => entry.id === store.sizeId) ?? defaultSize(catalog));

  onMount(() => {
    void serversStore.refreshDirectory().then(() => {
      cloud.dialMachines();
      cloud.chooseDefaultHost();
    });
  });

  // WHY $effect: machines dialed on mount connect after `refreshDirectory()` resolves;
  // keep the default selection synced as online hosts appear until the person chooses one.
  $effect(() => {
    if (allGroups.length > 0 && !cloud.chosenServerId) cloud.chooseDefaultHost();
  });
</script>

{#if store.isAddingComputer}
  <AddComputer mode="link" backLabel="Your hosts" onback={() => store.closeAddComputer()} />
{:else}
  {#if allGroups.length > 0}
    {#if hostCount > SHOWN_HOSTS_PER_GROUP}
      <label class="mt-1 mb-1 flex h-8.5 items-center gap-2 rounded-md border border-border px-2.5 focus-within:border-(--solus-text-secondary)">
        <SearchIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
        <input
          bind:value={query}
          class="min-w-0 flex-1 bg-transparent text-[13px] leading-4.5 text-(--solus-text-primary) outline-none placeholder:text-(--solus-text-tertiary)"
          placeholder="Search {hostCount} hosts"
          aria-label="Search hosts"
          autocomplete="off"
          spellcheck="false"
        />
      </label>
    {/if}
    <div bind:this={list} role="radiogroup" aria-label="Where your agents run" tabindex="-1" onkeydown={(event) => void handleRadioGroupKeydown(event, shownIds, cloud.chosenServerId, (next) => cloud.choose(next), list)}>
      {#each shownGroups as group (group.id)}
        <div class="flex justify-between pt-3.5 pb-0.5 text-[12px] leading-4 text-(--solus-text-tertiary)">
          <span class="font-medium">{group.label}</span>
          {#if group.hosts.length > 1}<span class="tabular-nums">{group.hosts.length}</span>{/if}
        </div>
        {#each group.shown as host (host.id)}
          <HostChoiceRow
            name={host.label}
            detail={hostChoiceDetail(host, group.id)}
            os={host.os}
            isCloud={group.id === "organization"}
            state={hostStateOf(host)}
            isChosen={cloud.chosenServerId === host.id}
            isTabbable={cloud.chosenServerId === host.id || (!hasVisibleChosen && host.id === shownIds[0])}
            onchoose={() => cloud.choose(host.id)}
          />
        {/each}
        {#if group.shown.length < group.hosts.length}
          <button
            type="button"
            class="ml-15 rounded-sm py-1 text-[13px] leading-4.5 font-medium text-(--solus-text-secondary) hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring"
            onclick={() => expandedGroups.add(group.id)}
          >
            Show {group.hosts.length - group.shown.length} more
          </button>
        {/if}
      {:else}
        <p class="m-0 py-3 text-[13px] leading-4.5 text-(--solus-text-tertiary)">No host has “{query}” in its name.</p>
      {/each}
    </div>
  {:else if store.machineTargets.cloud}
    <div class="flex items-start gap-3.5 py-3">
      <div class="flex min-w-0 flex-1 flex-col gap-0.75">
        <span class="text-[14px] leading-5 font-medium text-(--solus-text-primary)">{cloud.choices.cloudHost?.label ?? store.cloudHostDefaultName}</span>
        <span class="text-[13px] leading-4.75 text-(--solus-text-tertiary)">Solus runs it. Your agents work while you’re away.</span>
      </div>
      {#if !cloud.choices.cloudHost}
        <div class="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {#if sizes.length > 1 && size}
            <Select.Root type="single" value={size.id} onValueChange={(value) => (store.sizeId = value)}>
              <Select.Trigger aria-label="Cloud host size" class="h-7.5 rounded-md px-3 text-[13px]">{sizeSummary(size)}</Select.Trigger>
              <!-- The onboarding page is a z-[10005] layer; the menu opens above it. -->
              <Select.Content class="z-[10010]">
                {#each sizes as entry (entry.id)}
                  <Select.Item value={entry.id} label={sizeSummary(entry)} />
                {/each}
              </Select.Content>
            </Select.Root>
          {/if}
          <Select.Root type="single" value={String(store.idleTimeoutMinutes)} onValueChange={(value) => (store.idleTimeoutMinutes = Number(value))}>
            <Select.Trigger aria-label="Sleep after inactivity" class="h-7.5 rounded-md px-3 text-[13px]">Sleep: {formatManagedHostIdleTimeout(store.idleTimeoutMinutes)}</Select.Trigger>
            <Select.Content class="z-[10010]">
              {#each MANAGED_HOST_IDLE_TIMEOUT_OPTIONS as minutes (minutes)}
                <Select.Item value={String(minutes)} label={formatManagedHostIdleTimeout(minutes)} />
              {/each}
            </Select.Content>
          </Select.Root>
        </div>
      {/if}
    </div>
  {:else}
    <p class="m-0 py-2 text-[13px] leading-4.5 text-(--solus-text-tertiary)">Your organization has no cloud host you can use. Add a computer of your own.</p>
  {/if}
  {#if store.machineTargets.own}
    <p class="m-0 pt-2 pb-1 text-[13px] leading-4.5 text-(--solus-text-tertiary)">
      Want your agents on another computer?
      <button
        type="button"
        class="rounded-sm font-medium text-(--solus-text-primary) underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        onclick={() => store.openAddComputer()}
      >Install Solus on it →</button>
    </p>
  {/if}
  {#if cloud.hostError}
    <p class="m-0 pt-1 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">{cloud.hostError}</p>
  {/if}
{/if}
