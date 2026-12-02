<script lang="ts">
  /**
   * Your code, step 3 of the cloud flow (docs/plans/one-page-onboarding.md
   * decision 5): GitHub on the account, the repository to clone onto the host,
   * and the account's other connections. A project is a repository: choosing
   * one adds it to the organization, and "Clone and start" clones it where the
   * agents run. Each connection signs in through a small window and this page
   * changes the moment it reports back; the person never leaves the page.
   */
  import { onMount } from "svelte";
  import Icon from "@iconify/svelte";
  import { Check as CheckIcon, LoaderCircle as SpinnerIcon, Plus as PlusIcon, Search as SearchIcon } from "@lucide/svelte";
  import type { VaultOAuthProvider } from "@solus/contracts/vault";
  import { PROVIDER_LOGOS } from "../settings/lib/provider-logos";
  import { cloudConnectionsStore as connections } from "./cloud-connections.store.svelte";
  import { openSignInWindow } from "./lib/sign-in-popup";
  import { serversStore, workspaceProjectsStore } from "../../contexts";
  import { Button } from "../ui/button";
  import { hostHasManagedCompute } from "../servers/lib/managed-host";
  import { cloudOnboardingStore as cloud } from "./cloud-onboarding.store.svelte";
  import { repositoryRows } from "./lib/onboarding-repositories";
  import { handleRadioGroupKeydown } from "./lib/radio-keys";
  import { repositoryPreparationTitle } from "./lib/repository-preparation";
  import { openAccountConnections } from "./onboarding.store.svelte";

  let query = $state("");
  let repoList = $state<HTMLDivElement | null>(null);
  let isShowingMore = $state(false);
  const github = $derived(cloud.account?.github ?? null);
  const githubSignIn = $derived(connections.signIns.get("github"));
  /** The other connections the account keeps; one Atlassian grant covers Jira and Confluence. */
  const MORE_CONNECTIONS: { provider: VaultOAuthProvider; label: string }[] = [
    { provider: "google", label: "Google Drive" },
    { provider: "atlassian", label: "Jira and Confluence" },
  ];
  const projects = $derived(workspaceProjectsStore.projectsFor(cloud.workspaceServerId));
  const rows = $derived(repositoryRows(projects, cloud.repositories ?? [], query));
  const rowKeys = $derived(rows.map((row) => row.repositoryKey));
  const hasVisibleChosen = $derived(!!cloud.chosenRepositoryKey && rowKeys.includes(cloud.chosenRepositoryKey));
  const preparation = $derived(cloud.repositoryPreparation);
  const preparationTitle = $derived.by(() => {
    if (!preparation || !cloud.chosenRepositoryKey) return null;
    const host = serversStore.hostFor(preparation.serverId);
    const isStarting = hostHasManagedCompute(host) && serversStore.readinessFor(preparation.serverId).readiness !== "ready";
    return repositoryPreparationTitle(preparation.step, cloud.chosenRepositoryKey, host?.label ?? "the host", isStarting);
  });

  const readGithub = () =>
    cloud.refreshGithub().then(() => {
      if (cloud.account?.github && !cloud.repositories) void cloud.loadRepositories();
    });

  onMount(() => {
    void readGithub();
    // The sign-in window reports back the moment GitHub is connected.
    const stopWatching = connections.watch((provider) => {
      if (provider === "github") void readGithub();
    });
    // A sign-in the browser opened in a tab instead: coming back asks again.
    const onFocus = () => void readGithub();
    window.addEventListener("focus", onFocus);
    return () => {
      stopWatching();
      window.removeEventListener("focus", onFocus);
    };
  });

  function connect(provider: VaultOAuthProvider) {
    void connections.connect(provider, openSignInWindow());
  }
</script>

<div class="flex min-h-12 items-center gap-3.5">
  <span class="flex w-5 shrink-0 justify-center text-(--solus-text-secondary)"><Icon icon="simple-icons:github" width={16} height={16} /></span>
  <span class="min-w-0 flex-1 text-[14px] leading-5 font-medium text-(--solus-text-primary)">
    GitHub{#if github?.login}<span class="font-normal text-(--solus-text-tertiary)"> · {github.login}</span>{/if}
  </span>
  <div class="flex w-30 shrink-0 items-center justify-end gap-1.25 text-[13px] font-medium">
    {#if github}
      <CheckIcon size={16} strokeWidth={2.8} class="text-(--solus-status-live)" aria-hidden="true" />
      <span class="sr-only">Connected</span>
    {:else if githubSignIn?.step === "open"}
      <SpinnerIcon size={16} class="animate-spin text-(--solus-text-tertiary) motion-reduce:animate-none" aria-hidden="true" />
      <span class="sr-only">Signing in</span>
      <button type="button" class="ml-2 rounded-sm text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring" onclick={() => connections.cancel("github")}>Cancel</button>
    {:else}
      <Button variant="outline" size="sm" class="h-7.5 rounded-md px-3 text-[13px]" onclick={() => connect("github")}>{githubSignIn?.step === "failed" ? "Try again" : "Connect"}</Button>
    {/if}
  </div>
</div>
{#if !github && githubSignIn?.step === "failed"}
  <p class="m-0 pb-2 pl-8.5 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">{githubSignIn.message}</p>
{/if}

{#if !github && githubSignIn?.step === "open"}
  <!-- Where the repositories arrive: they load the moment GitHub reports back. -->
  <div class="flex flex-col gap-1 pl-8.5" aria-hidden="true">
    <div class="flex h-8.5 items-center gap-2 rounded-md border border-border px-3 text-[13px] text-(--solus-text-tertiary) opacity-60"><SearchIcon size={13} />Search repositories</div>
    {#each [0, 1] as index (index)}
      <div class="flex h-9.5 items-center gap-3.5"><span class="size-4 rounded-full border-[1.5px] border-border"></span><span class="h-2.5 rounded-full bg-(--wash-2)" class:w-44={index === 0} class:w-30={index === 1}></span></div>
    {/each}
  </div>
{/if}

{#if github}
  <div class="flex flex-col gap-1 pl-8.5">
    <label class="flex h-8.5 items-center gap-2 rounded-md border border-border px-3 focus-within:border-ring">
      <SearchIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
      <input
        bind:value={query}
        class="min-w-0 flex-1 bg-transparent text-[13px] text-(--solus-text-primary) outline-none placeholder:text-(--solus-text-tertiary)"
        placeholder={cloud.repositories ? `Search ${cloud.repositories.length} repositories` : "Search repositories"}
        aria-label="Search repositories"
      />
    </label>
    {#if cloud.repositoriesError}
      <div class="flex min-h-10 items-center gap-3">
        <p class="m-0 min-w-0 flex-1 text-[13px] text-(--solus-status-error)" role="alert">{cloud.repositoriesError}</p>
        <Button variant="ghost" size="sm" class="h-7.5 rounded-md px-3 text-[13px]" onclick={() => void cloud.loadRepositories()}>Try again</Button>
      </div>
    {:else if !cloud.repositories && projects.length === 0}
      {#each [0, 1, 2] as index (index)}
        <div class="flex h-9.5 items-center gap-3.5"><span class="size-4 rounded-full bg-(--wash-2)"></span><span class="h-2.5 w-40 rounded-full bg-(--wash-2)"></span></div>
      {/each}
    {:else if rows.length === 0}
      <p class="m-0 py-2 text-[13px] text-(--solus-text-tertiary)">{query ? "No repository matches." : "Your GitHub account has no repositories Solus can read."}</p>
    {:else}
      <div
        bind:this={repoList}
        role="radiogroup"
        aria-label="Repository to clone"
        tabindex="-1"
        onkeydown={(event) => {
          if (preparation) return;
          void handleRadioGroupKeydown(event, rowKeys, cloud.chosenRepositoryKey, (next) => (cloud.chosenRepositoryKey = next), repoList);
        }}
      >
        {#each rows as row, index (row.repositoryKey)}
          {@const isChosen = cloud.chosenRepositoryKey === row.repositoryKey}
          <button
            type="button"
            role="radio"
            aria-checked={isChosen}
            tabindex={isChosen || (!hasVisibleChosen && index === 0) ? 0 : -1}
            disabled={!!preparation}
            class="flex h-9.5 w-full min-w-0 items-center gap-3.5 overflow-hidden rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring"
            onclick={() => (cloud.chosenRepositoryKey = row.repositoryKey)}
          >
            <span class="flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px]" class:border-(--solus-text-primary)={isChosen} class:border-border={!isChosen} aria-hidden="true">
              {#if isChosen}<span class="size-2 rounded-full bg-(--solus-text-primary)"></span>{/if}
            </span>
            <span class="min-w-0 flex-1 truncate text-[14px] leading-5 text-(--solus-text-primary)" class:font-medium={isChosen}>{row.name}</span>
            <span class="shrink-0 text-[12px] leading-4 text-(--solus-text-tertiary)">{row.isProject ? "Already a project" : row.detail}</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if preparationTitle}
      <p class="m-0 flex items-center gap-2 text-[13px] leading-4.5 text-(--solus-text-tertiary)" role="status">
        <SpinnerIcon size={13} class="animate-spin motion-reduce:animate-none" />{preparationTitle}
      </p>
    {:else if cloud.repositoryPreparationError}
      <p class="m-0 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">{cloud.repositoryPreparationError}</p>
    {/if}
  </div>
{/if}

{#if isShowingMore}
  <div class="mt-1.5 flex flex-col border-t border-border pt-2">
    <div class="flex h-8 items-center gap-3.5">
      <span class="min-w-0 flex-1 text-[13px] leading-4.5 font-medium text-(--solus-text-secondary)">More connections</span>
      <button type="button" class="rounded-sm text-[13px] font-medium text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring" onclick={() => (isShowingMore = false)}>Hide</button>
    </div>
    {#each MORE_CONNECTIONS as connection (connection.provider)}
      {@const signIn = connections.signIns.get(connection.provider)}
      {@const isConnected = connections.connected(connection.provider)}
      <div class="flex min-h-10 items-center gap-3.5">
        <span class="flex w-5 shrink-0 justify-center"><Icon icon={PROVIDER_LOGOS[connection.provider]} width={16} height={16} /></span>
        <span class="min-w-0 flex-1 truncate text-[14px] leading-5 font-medium text-(--solus-text-primary)">{connection.label}</span>
        <div class="flex w-30 shrink-0 items-center justify-end gap-1.25 text-[13px]">
          {#if isConnected}
            <CheckIcon size={16} strokeWidth={2.8} class="text-(--solus-status-live)" aria-hidden="true" /><span class="sr-only">Connected</span>
          {:else if signIn?.step === "open"}
            <SpinnerIcon size={16} class="animate-spin text-(--solus-text-tertiary) motion-reduce:animate-none" aria-hidden="true" /><span class="sr-only">Signing in</span>
          {:else}
            <Button variant="outline" size="sm" class="h-7.5 rounded-md px-3 text-[13px]" onclick={() => connect(connection.provider)}>{signIn?.step === "failed" ? "Try again" : "Connect"}</Button>
          {/if}
        </div>
      </div>
      {#if signIn?.step === "failed" && !isConnected}
        <p class="m-0 pb-1 pl-8.5 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">{signIn.message}</p>
      {/if}
    {/each}
    <div class="flex min-h-10 items-center gap-3.5">
      <span class="flex w-5 shrink-0 justify-center text-(--solus-text-tertiary)"><PlusIcon size={14} /></span>
      <button type="button" class="min-w-0 truncate rounded-sm text-left text-[14px] leading-5 text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring" onclick={openAccountConnections}>Linear, MCP servers, and more</button>
    </div>
  </div>
{:else}
  <div class="flex min-h-12 items-center gap-3.5">
    <span class="flex w-5 shrink-0 justify-center text-(--solus-text-tertiary)"><PlusIcon size={14} /></span>
    <span class="min-w-0 flex-1 text-[14px] leading-5 text-(--solus-text-secondary)">Google Drive, Jira, Confluence</span>
    <div class="flex w-30 shrink-0 justify-end">
      <Button variant="ghost" size="sm" class="h-7.5 rounded-md px-2 text-[13px] font-medium" onclick={() => (isShowingMore = true)}>Connect more</Button>
    </div>
  </div>
{/if}
