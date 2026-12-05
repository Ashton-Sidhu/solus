<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { Folder as FolderIcon, FolderGit2 as RepositoryIcon } from "@lucide/svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getSurfaceContext } from "../../contexts/app/surface-context.svelte";
  import { projectFaviconResolver } from "../../lib/project-favicon";

  interface Props {
    isRepository: boolean;
    name: string;
    note: string;
    path?: string | null;
    place?: { serverId: string; path: string } | null;
    trailing?: Snippet;
  }
  let { isRepository, name, note, path = null, place = null, trailing }: Props = $props();

  const surface = getSurfaceContext();
  const placeKey = $derived(place ? `${place.serverId}\0${place.path}` : "");
  let favicon = $state<{ key: string; url: string | null }>({ key: "", url: null });

  $effect(() => {
    const key = placeKey;
    const current = untrack(() => place);
    if (!current) return;
    let isCancelled = false;
    untrack(() =>
      projectFaviconResolver.resolve({
        serverId: current.serverId,
        projectRoot: current.path,
        origin: serverConnections.httpOriginFor(current.serverId),
        api: serverConnections.apiFor(current.serverId),
        ctx: surface.ctxForDirectory(current.path),
      }),
    )
      .then((url) => {
        if (!isCancelled) favicon = { key, url };
      })
      .catch(() => {
        if (!isCancelled) favicon = { key, url: null };
      });
    return () => {
      isCancelled = true;
    };
  });

  const faviconUrl = $derived(favicon.key === placeKey ? favicon.url : null);
</script>

<div class="group/folder flex min-h-10 min-w-0 items-center gap-3 rounded-lg px-2 py-1 hover:bg-[var(--wash-1)] focus-within:bg-[var(--wash-1)]">
  {#if faviconUrl}
    <img
      src={faviconUrl}
      alt=""
      aria-hidden="true"
      class="size-[18px] shrink-0 rounded-[0.1875rem] object-contain"
      onerror={() => (favicon = { key: placeKey, url: null })}
    />
  {:else if isRepository}
    <RepositoryIcon size={18} class="shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
  {:else}
    <FolderIcon size={18} class="shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
  {/if}
  <div class="flex min-w-0 flex-1 items-baseline gap-3">
    <span class="max-w-[50%] shrink-0 truncate text-workspace-chrome font-medium text-foreground" title={name}>{name}</span>
    <span class="min-w-0 flex-1 truncate text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground" title={note}>{note}</span>
    {#if path}
      <span class="max-w-[45%] shrink truncate text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground @max-[30rem]:hidden" title={path}>{path}</span>
    {/if}
  </div>
  {#if trailing}{@render trailing()}{/if}
</div>
