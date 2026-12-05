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
    place?: { serverId: string; path: string } | null;
    trailing?: Snippet;
  }
  let { isRepository, name, note, place = null, trailing }: Props = $props();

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

<div class="group/folder flex min-h-11 min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-[var(--wash-1)] focus-within:bg-[var(--wash-1)]">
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
  <div class="flex min-w-0 flex-1 flex-col">
    <span class="truncate text-workspace-chrome text-foreground" title={name}>{name}</span>
    <span class="truncate text-chrome-dense text-muted-foreground" title={note}>{note}</span>
  </div>
  {#if trailing}{@render trailing()}{/if}
</div>
