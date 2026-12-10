<script lang="ts">
  import { untrack } from "svelte";
  import type { ProjectIconCell } from "@solus/client-core/project-icon";
  import { projectMark, PROJECT_TILE_COLORS, type ProjectMark } from "@solus/contracts/project-badge";
  import { getSurfaceContext } from "../../contexts/app/surface-context.svelte";
  import { tileCells, type TileFavicon as Favicon, type TileFolder } from "../../lib/tile-favicons";
  import TileFavicon from "./TileFavicon.svelte";

  interface Props {
    mark: ProjectMark;
    folders: readonly TileFolder[];
    hasManyFolders?: boolean;
    showsFavicon?: boolean;
  }
  let { mark, folders, hasManyFolders = false, showsFavicon = true }: Props = $props();

  const surface = getSurfaceContext();
  const colors = $derived(PROJECT_TILE_COLORS[mark.color]);
  const readKey = $derived(hasManyFolders || showsFavicon ? JSON.stringify(folders) : "");
  let read = $state.raw<{ key: string; cells: ProjectIconCell<Favicon>[] }>({ key: "", cells: [] });
  const isPending = $derived(readKey !== "" && read.key !== readKey);
  const cells = $derived(read.key === readKey ? read.cells : []);

  $effect(() => {
    const key = readKey;
    if (!key) return;
    let isCancelled = false;
    void untrack(() => tileCells(folders, (path) => surface.ctxForDirectory(path)))
      .catch(() => [])
      .then((found) => {
        if (!isCancelled) read = { key, cells: found };
      });
    return () => {
      isCancelled = true;
    };
  });

  const isNeutral = (favicon: Favicon) => favicon.fit === "dark" || favicon.fit === "light";
  const folderColors = (name: string) => PROJECT_TILE_COLORS[projectMark({ name }).color];

  function dropFavicon(favicon: Favicon) {
    read = { key: read.key, cells: read.cells.map((cell) => (cell.favicon === favicon ? { name: cell.name, favicon: null } : cell)) };
  }
</script>

{#snippet letters(one: string, two: string)}
  {#if mark.emoji}
    <span class="leading-none {two}">{mark.emoji}</span>
  {:else}
    <span class="leading-none font-bold tracking-tight [text-box:trim-both_cap_alphabetic] {one} @min-[28px]/tile:hidden">{[...mark.letters][0] ?? ""}</span>
    <span class="hidden leading-none font-bold tracking-tight [text-box:trim-both_cap_alphabetic] @min-[28px]/tile:inline {mark.letters.length > 1 ? two : one}">{mark.letters}</span>
  {/if}
{/snippet}

<span class="relative size-full shrink-0 [container:tile/size]" aria-hidden="true">
  {#if hasManyFolders}
    <span
      class="absolute inset-y-0 left-0 flex w-[53.125cqw] items-center justify-center rounded-l-[22cqw] rounded-r-[11cqw] [container-type:size]"
      style:background={colors.background}
      style:color={colors.letter}
    >
      {@render letters("text-[length:100cqw]", "text-[length:54cqw]")}
    </span>
    {#each [0, 1] as index (index)}
      {@const cell = cells[index]}
      {@const favicon = cell?.favicon}
      <span class="absolute right-0 h-[48.4cqh] w-[40.625cqw] rounded-[11cqw] {index === 0 ? 'top-0 rounded-tr-[22cqw]' : 'bottom-0 rounded-br-[22cqw]'}">
        {#if !cell}
          <span class="absolute inset-0 rounded-[inherit] {index === 0 ? 'opacity-65' : 'opacity-40'}" style:background={colors.background}></span>
        {:else if favicon}
          <span
            class="absolute inset-0 rounded-[inherit] @min-[28px]/tile:opacity-20 {isNeutral(favicon) ? 'bg-[#2E2C28] dark:bg-white' : ''}"
            style:background={isNeutral(favicon) ? undefined : (favicon.color ?? folderColors(cell.name).background)}
          ></span>
          <span class="absolute inset-0 hidden rounded-[inherit] @min-[28px]/tile:block">
            <TileFavicon {favicon} isInset onerror={() => dropFavicon(favicon)} />
          </span>
        {:else}
          <span
            class="absolute inset-0 flex items-center justify-center rounded-[inherit] text-[length:32cqw] leading-none font-bold"
            style:background={folderColors(cell.name).background}
            style:color={folderColors(cell.name).letter}
          ><span class="hidden [text-box:trim-both_cap_alphabetic] @min-[28px]/tile:inline">{[...projectMark({ name: cell.name }).letters][0] ?? ""}</span></span>
        {/if}
      </span>
    {/each}
  {:else if cells[0]?.favicon}
    {@const favicon = cells[0].favicon}
    <span class="absolute inset-0 rounded-[25%]">
      <TileFavicon {favicon} onerror={() => dropFavicon(favicon)} />
    </span>
  {:else if !isPending}
    <span class="absolute inset-0 flex items-center justify-center rounded-[25%]" style:background={colors.background} style:color={colors.letter}>
      {@render letters("text-[length:64cqh]", "text-[length:50cqh]")}
    </span>
  {/if}
</span>
