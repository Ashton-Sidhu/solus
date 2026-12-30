<script lang="ts">
  import { BookMarked, Code2, Clock3, FolderCheck, GitBranch, Star } from "@lucide/svelte";
  import { repositoryKeyFromRemoteUrl } from "@solus/contracts/repository-key";
  import type { GithubClonePreview } from "@solus/contracts/types";
  import { abbreviateHome } from "../../lib/paths";
  import type { OpenProjectStore } from "./open-project.store.svelte";
  import type { RepositoryOption } from "./lib/open-project-home";

  let { repository, store, compact = false }: {
    repository: RepositoryOption;
    store: OpenProjectStore;
    compact?: boolean;
  } = $props();

  const key = $derived(repositoryKeyFromRemoteUrl(repository.cloneUrl) ?? "");
  const host = $derived(key.split("/")[0]);
  const slug = $derived([...key.split("/").slice(1, -1), repository.name].join("/"));
  const githubSlug = $derived(host === "github.com" ? key.slice("github.com/".length) : null);
  let details = $state.raw<GithubClonePreview | null>(null);
  let loading = $state(false);
  let unavailable = $state(false);

  $effect(() => {
    const name = githubSlug;
    const serverId = store.serverId;
    details = null;
    unavailable = false;
    loading = !!name && !!serverId;
    if (!name || !serverId) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const result = await store.githubClonePreview(name);
        if (current) {
          details = result;
          unavailable = !result;
        }
      } catch {
        if (current) unavailable = true;
      } finally {
        if (current) loading = false;
      }
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  });
</script>

<span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1.5 {compact ? 'py-1' : 'rounded-[10px] border border-(--solus-container-border) p-4'}">
  <BookMarked size={16} class="mt-1 text-muted-foreground" />
  <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
    <span class="min-w-0 break-all text-base leading-6 font-semibold text-foreground">{details?.fullName ?? slug}</span>
    {#if details}
      <span class="rounded-full border border-border px-2 py-px text-[11px] font-medium capitalize text-muted-foreground">{details.visibility}</span>
      {#if details.archived}<span class="text-xs text-muted-foreground">Archived</span>{/if}
    {/if}
    {#if host && !githubSlug}<span class="truncate text-xs text-muted-foreground">{host}</span>{/if}
  </span>
  {#if details?.description}
    <span class="col-start-2 text-pretty break-words text-sm leading-5 text-(--solus-text-secondary)">{details.description}</span>
  {/if}
  {#if details}
    <span class="col-start-2 mt-1 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      {#if details.language}<span class="inline-flex items-center gap-1.5" title="Primary language"><Code2 size={13} />{details.language}</span>{/if}
      {#if details.defaultBranch}<span class="inline-flex min-w-0 items-center gap-1.5" title="Default branch"><GitBranch size={13} /><span class="truncate">{details.defaultBranch}</span></span>{/if}
      <span class="inline-flex items-center gap-1.5"><Star size={13} />{details.stars.toLocaleString()} {details.stars === 1 ? "star" : "stars"}</span>
      {#if details.pushedAt}
        <span class="inline-flex items-center gap-1.5" title={new Date(details.pushedAt).toLocaleString()}><Clock3 size={13} />Last push {new Date(details.pushedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
      {/if}
    </span>
  {:else if loading}
    <span class="col-start-2 text-xs text-muted-foreground" role="status">Reading repository details…</span>
  {:else if unavailable}
    <span class="col-start-2 text-xs text-muted-foreground">Repository details unavailable from GitHub.</span>
  {:else}
    <span class="col-start-2 text-xs text-muted-foreground">{store.protocol.toUpperCase()} · {store.hostName}</span>
  {/if}
  {#if repository.folderPath}
    <span class="col-start-2 flex items-center gap-1.5 text-xs text-muted-foreground"><FolderCheck size={14} />On {store.hostName} · <span class="truncate" title={repository.folderPath}>{abbreviateHome(repository.folderPath)}</span></span>
  {/if}
</span>
