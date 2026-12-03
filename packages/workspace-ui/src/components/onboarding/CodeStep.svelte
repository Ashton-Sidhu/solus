<script lang="ts">
  /**
   * Your code, step 3 of the cloud flow (docs/plans/one-page-onboarding.md
   * decision 5): GitHub on the account, which is optional, and the
   * repositories to clone onto the host. A project is a repository: "Clone and
   * start" adds each chosen one to the organization, clones it where the
   * agents run, and opens the new chat in the first one. GitHub signs in
   * through a small window and this page changes the moment it reports back;
   * the person never leaves the page.
   */
  import { onMount } from "svelte";
  import Icon from "@iconify/svelte";
  import { Check as CheckIcon, LoaderCircle as SpinnerIcon, Search as SearchIcon } from "@lucide/svelte";
  import type { VaultOAuthProvider } from "@solus/contracts/vault";
  import { cloudConnectionsStore as connections } from "./cloud-connections.store.svelte";
  import { openSignInWindow } from "./lib/sign-in-popup";
  import { serversStore, workspaceProjectsStore } from "../../contexts";
  import { Button } from "../ui/button";
  import { hostHasManagedCompute } from "../servers/lib/managed-host";
  import { cloudOnboardingStore as cloud } from "./cloud-onboarding.store.svelte";
  import { repositoryRows } from "./lib/onboarding-repositories";
  import { chosenRepositoriesSummary, repositoryPreparationTitle } from "./lib/repository-preparation";

  let query = $state("");
  const github = $derived(cloud.account?.github ?? null);
  const githubSignIn = $derived(connections.signIns.get("github"));
  const projects = $derived(workspaceProjectsStore.projectsFor(cloud.workspaceServerId));
  const rows = $derived(repositoryRows(projects, cloud.repositories ?? [], query));
  const chosenSummary = $derived(chosenRepositoriesSummary([...cloud.chosenRepositoryKeys]));
  const preparation = $derived(cloud.repositoryPreparation);
  const preparationTitle = $derived.by(() => {
    if (!preparation) return null;
    const host = serversStore.hostFor(preparation.serverId);
    const isStarting = hostHasManagedCompute(host) && serversStore.readinessFor(preparation.serverId).readiness !== "ready";
    return repositoryPreparationTitle(preparation.step, preparation.repositoryKey, host?.label ?? "the host", isStarting);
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
      <div class="flex h-9.5 items-center gap-3.5"><span class="size-4 rounded-[4px] border-[1.5px] border-border"></span><span class="h-2.5 rounded-full bg-(--wash-2)" class:w-44={index === 0} class:w-30={index === 1}></span></div>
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
        <div class="flex h-9.5 items-center gap-3.5"><span class="size-4 rounded-[4px] bg-(--wash-2)"></span><span class="h-2.5 w-40 rounded-full bg-(--wash-2)"></span></div>
      {/each}
    {:else if rows.length === 0}
      <p class="m-0 py-2 text-[13px] text-(--solus-text-tertiary)">{query ? "No repository matches." : "Your GitHub account has no repositories Solus can read."}</p>
    {:else}
      <div role="group" aria-label="Repositories to clone">
        {#each rows as row (row.repositoryKey)}
          {@const isChosen = cloud.chosenRepositoryKeys.has(row.repositoryKey)}
          <button
            type="button"
            role="checkbox"
            aria-checked={isChosen}
            disabled={!!preparation}
            class="flex h-9.5 w-full min-w-0 items-center gap-3.5 overflow-hidden rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring"
            onclick={() => cloud.toggleRepository(row.repositoryKey)}
          >
            {#if isChosen}
              <span class="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-(--solus-text-primary)" aria-hidden="true">
                <svg width="10" height="10" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="var(--background)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </span>
            {:else}
              <span class="size-4 shrink-0 rounded-[4px] border-[1.5px] border-border" aria-hidden="true"></span>
            {/if}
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
    {:else if chosenSummary}
      <p class="m-0 text-[13px] leading-4.5 text-(--solus-text-tertiary)">{chosenSummary}</p>
    {/if}
  </div>
{/if}

