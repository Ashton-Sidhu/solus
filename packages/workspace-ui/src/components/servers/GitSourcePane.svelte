<script lang="ts">
  import Icon from "@iconify/svelte";
  import { FolderCheck as HeldFolderIcon, Link2 as GitUrlIcon, LoaderCircle as LoaderIcon, Lock as PrivateIcon, Search as SearchIcon } from "@lucide/svelte";
  import { tick } from "svelte";
  import { runtime } from "../../contexts";
  import { eventMatches } from "../../lib/keybindings/match";
  import { abbreviateHome } from "../../lib/paths";
  import { relativeTime } from "../../lib/relative-time";
  import { getPopoverLayer } from "../popoverLayer.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { FILTER_SEARCH_FIELD, FILTER_SEARCH_ICON, FILTER_SEARCH_INPUT } from "../ui/list-page/filter-styles";
  import DevicePrompt from "./DevicePrompt.svelte";
  import type { OpenProjectStore } from "./open-project.store.svelte";
  import OpenProjectFooter from "./OpenProjectFooter.svelte";

  interface Props {
    store: OpenProjectStore;
    localIdentity?: { name: string; email: string } | null;
    onBack: () => void;
    backLabel: string;
  }

  let { store, localIdentity = null, onBack, backLabel }: Props = $props();

  const layer = getPopoverLayer();

  let inputEl: HTMLInputElement | HTMLTextAreaElement | null = $state(null);
  let paneEl: HTMLDivElement | null = $state(null);
  let listEl: HTMLDivElement | null = $state(null);
  let protocolMenuOpen = $state(false);

  const repository = $derived(store.selectedRepository);
  const isConnecting = $derived(store.setup?.runningStep === "github");
  const canConnect = $derived(store.capabilities?.gitAuth?.github === true);
  const connectError = $derived(store.setup?.stepError?.step === "github" ? store.setup.stepError.message : null);

  $effect(() => {
    const target = inputEl ?? paneEl;
    if (!store.gitSection || !target || runtime.shouldSuppressFocus) return;
    const frame = requestAnimationFrame(() => target.focus());
    return () => cancelAnimationFrame(frame);
  });

  async function moveSelection(offset: number) {
    store.moveSelection(offset);
    await tick();
    listEl?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (eventMatches(e, { alt: true, code: "KeyF" }) && store.clonesSelection) store.browseCloneParent();
    else if (e.target !== inputEl) return;
    else if (e.key === "Enter") void store.submit();
    else if (store.gitSection === "github" && e.key === "ArrowDown") void moveSelection(1);
    else if (store.gitSection === "github" && e.key === "ArrowUp") void moveSelection(-1);
    else return;
    e.preventDefault();
  }
</script>

{#snippet message(title: string, detail: string)}
  <div class="text-sm font-medium">{title}</div>
  <p class="m-0 max-w-sm text-pretty text-xs text-muted-foreground">{detail}</p>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={paneEl} tabindex="-1" class="flex min-h-0 flex-1 flex-col outline-none" onkeydown={handleKeyDown}>
  {#if store.gitSection === "github"}
    {#if store.needsGithubOnHost}
      <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-y-auto p-6 text-center">
        <Icon icon="simple-icons:github" width={20} class="text-muted-foreground" />
        {#if store.setup?.deviceCode}
          <DevicePrompt
            url={store.setup.deviceCode.verificationUri}
            code={store.setup.deviceCode.userCode}
            why="Confirm this code on GitHub, then come back."
            oncancel={() => void store.setup?.cancelGithubConnect()}
          />
        {:else if canConnect}
          {@render message("Connect GitHub", `Solus lists your repositories here and clones the private ones on ${store.hostName}.`)}
          {#if connectError}
            <p class="m-0 max-w-sm text-pretty text-xs text-(--solus-status-error)" role="alert">{connectError}</p>
          {/if}
          <Button class="mt-2 text-[0.8125rem] pointer-coarse:h-11" disabled={isConnecting} onclick={() => void store.connectGithub()}>
            {isConnecting ? "Waiting for GitHub…" : "Connect GitHub"}
          </Button>
        {:else}
          {@render message(`${store.hostName} is not signed in to GitHub`, "Use Git URL to clone a repository.")}
          <Button variant="outline" class="mt-2 text-[0.8125rem] pointer-coarse:h-11" onclick={() => store.showGitSection("url")}>Use a Git URL</Button>
        {/if}
      </div>
    {:else}
      <div class="flex shrink-0 px-4 pb-2">
        <div class="{FILTER_SEARCH_FIELD} pointer-coarse:h-11">
          <SearchIcon size={14} class={FILTER_SEARCH_ICON} />
          <Input
            bind:ref={inputEl}
            bind:value={() => store.repoQuery, (query) => store.setRepoQuery(query)}
            bare
            class={FILTER_SEARCH_INPUT}
            placeholder="Search your repositories"
            spellcheck={false}
            autocomplete="off"
            autocapitalize="off"
            dictation={false}
            role="combobox"
            aria-label="Search your repositories"
            aria-autocomplete="list"
            aria-expanded={store.listedRepositories.length > 0}
            aria-controls="git-source-list"
            aria-activedescendant={repository ? `git-source-option-${store.selectedIndex}` : undefined}
          />
        </div>
      </div>

      <div class="flex h-8 shrink-0 items-center gap-4 pl-4 pr-5 text-xs text-muted-foreground select-none" aria-hidden="true">
        <span class="min-w-0 flex-1 truncate">Name</span>
        <span class="w-28 shrink-0 @max-[26rem]/picker:hidden">Updated</span>
        <span class="w-36 shrink-0 @max-[32rem]/picker:hidden">On {store.hostName}</span>
      </div>

      <div bind:this={listEl} id="git-source-list" role="listbox" aria-label="GitHub repositories" class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2">
        {#each store.listedRepositories as item, index (item.cloneUrl)}
          {@const selected = index === store.selectedIndex}
          <button
            type="button"
            id="git-source-option-{index}"
            role="option"
            aria-selected={selected}
            tabindex={-1}
            class="flex h-9 w-full items-center gap-4 overflow-hidden rounded-lg pl-2 pr-3 text-left text-[0.8125rem] [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto] pointer-coarse:h-11
              {selected ? 'bg-[var(--wash-3)]' : 'hover:bg-[var(--wash-1)]'}"
            onmousedown={(event) => event.preventDefault()}
            onclick={() => store.select(index)}
            ondblclick={() => void store.submit()}
          >
            <span class="flex min-w-0 flex-1 items-center gap-3">
              <Icon icon="simple-icons:github" width={16} class="shrink-0 text-muted-foreground" />
              <span class="min-w-0 truncate"><span class="text-muted-foreground">{item.owner}/</span>{item.name}</span>
              {#if item.isPrivate}<PrivateIcon size={12} class="shrink-0 text-muted-foreground" aria-label="Private" />{/if}
            </span>
            <span class="w-28 shrink-0 truncate text-xs text-muted-foreground @max-[26rem]/picker:hidden">
              {item.updatedAt ? relativeTime(Date.parse(item.updatedAt)) : ""}
            </span>
            <span class="w-36 shrink-0 truncate text-xs text-muted-foreground @max-[32rem]/picker:hidden" title={item.folderPath ?? undefined}>
              {item.folderPath ? abbreviateHome(item.folderPath) : "—"}
            </span>
          </button>
        {:else}
          <div class="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            {#if store.reposError}
              {@render message("Couldn’t read your repositories", store.reposError)}
              <Button variant="outline" class="mt-2 text-[0.8125rem] pointer-coarse:h-11" onclick={() => void store.loadRepos()}>Try again</Button>
            {:else if store.reposLoading || store.reposConnected === null}
              <span class="flex items-center gap-2 text-xs text-muted-foreground" role="status">
                <LoaderIcon size={14} class="animate-spin motion-reduce:animate-none" />
                Reading your repositories…
              </span>
            {:else if store.repoQuery.trim()}
              {@render message(`Nothing matches “${store.repoQuery.trim()}”`, "Use Git URL for a repository that is not yours.")}
            {:else}
              {@render message("No repositories", "Use Git URL to clone a repository.")}
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {:else}
    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4 pt-px">
      <div class="{FILTER_SEARCH_FIELD} flex-none! pointer-coarse:h-11">
        <GitUrlIcon size={14} class={FILTER_SEARCH_ICON} />
        <Input
          bind:ref={inputEl}
          bind:value={() => store.urlQuery, (query) => store.setUrlQuery(query)}
          bare
          class={FILTER_SEARCH_INPUT}
          placeholder="https://github.com/owner/name.git"
          spellcheck={false}
          autocomplete="off"
          autocapitalize="off"
          dictation={false}
          aria-label="Git URL"
          aria-describedby="git-source-url-state"
        />
      </div>
      <div id="git-source-url-state" class="text-[0.8125rem]">
        {#if repository}
          <dl class="m-0 grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-2">
            <dt class="text-muted-foreground">Repository</dt>
            <dd class="m-0 truncate">{repository.name}</dd>
            {#if repository.owner}
              <dt class="text-muted-foreground">From</dt>
              <dd class="m-0 truncate">{repository.owner}</dd>
            {/if}
            {#if repository.folderPath}
              <dt class="text-muted-foreground">On {store.hostName}</dt>
              <dd class="m-0 flex min-w-0 items-center gap-1.5">
                <HeldFolderIcon size={14} class="shrink-0 text-primary" />
                <span class="truncate" title={repository.folderPath}>{abbreviateHome(repository.folderPath)}</span>
              </dd>
            {/if}
          </dl>
        {:else if store.urlQuery.trim()}
          <p class="m-0 text-pretty text-xs text-muted-foreground">This is not a Git URL yet. Use an HTTPS or SSH URL, or owner/name for GitHub.</p>
        {:else}
          <p class="m-0 text-pretty text-xs text-muted-foreground">Paste an HTTPS or SSH URL from any Git host, or type owner/name for GitHub.</p>
        {/if}
      </div>
    </div>
  {/if}

  <OpenProjectFooter {store} {localIdentity} layerEl={layer.el} bind:protocolMenuOpen {onBack} {backLabel} onSubmit={() => void store.submit()} />
</div>
