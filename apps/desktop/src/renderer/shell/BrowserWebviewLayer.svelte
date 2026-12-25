<script lang="ts">
  import { browserStore } from "@solus/workspace-ui/contexts/browser/browser.store.svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { browserOverlays } from "@solus/workspace-ui/components/browser/lib/browser-overlays.svelte";
  import { nativeSurfaces } from "@solus/workspace-ui/components/browser/lib/native-surface-coordinator.svelte";
  import { stageDrag } from "@solus/workspace-ui/components/browser/lib/stage-drag.svelte";
  import {
    BROWSER_BLANK_URL,
    browserInputNotice,
    browserProfilePartition,
  } from "@solus/contracts/browser-types";
  import { placeGuest } from "@solus/workspace-ui/components/browser/lib/stage-math";
  import {
    browserGuest,
    shouldUseNativeBrowser,
    supportsNativeBrowser,
  } from "@solus/workspace-ui/components/browser/lib/browser-guest";


  const canHostNatively = supportsNativeBrowser();

  const settled = (): void => {};
  const eligibleNativeKeys = $derived(
    new Set(
      browserStore.entries.flatMap((entry) => {
        const key = browserStore.keyOf(entry.serverId, entry.page.browserPageId);
        return shouldUseNativeBrowser(
          canHostNatively,
          entry.serverId,
          serverConnections.localServerId(),
          entry.page,
          browserStore.devicePersonKey,
        )
          ? [key]
          : [];
      }),
    ),
  );

  $effect(() => nativeSurfaces.retain(eligibleNativeKeys));

  const nativePages = $derived(
    browserStore.entries.filter((entry) => {
      const key = browserStore.keyOf(entry.serverId, entry.page.browserPageId);
      return (
        nativeSurfaces.mountedKeys.has(key) &&
        shouldUseNativeBrowser(
          canHostNatively,
          entry.serverId,
          serverConnections.localServerId(),
          entry.page,
          browserStore.devicePersonKey,
        )
      );
    }),
  );

  function guestCrashed(key: string): void {
    if (nativeSurfaces.recoverAfterCrash(key, Date.now()) === "retrying") return;
    void browserStore.detachSurface(key, "crashed").catch(settled);
  }
</script>

{#if nativePages.length}
    {#each nativePages as entry (`${entry.page.browserPageId}:${nativeSurfaces.generationOf(
      browserStore.keyOf(entry.serverId, entry.page.browserPageId),
    )}`)}
      {@const key = browserStore.keyOf(entry.serverId, entry.page.browserPageId)}
      {@const placement = placeGuest(
        entry.page.viewport,
        nativeSurfaces.rects.get(key),
      )}
      <div
        class="fixed"
        inert={browserInputNotice(entry.page) !== null}
        class:pointer-events-auto={placement.onScreen && !stageDrag.active}
        class:pointer-events-none={!placement.onScreen || stageDrag.active}
        style:left="{placement.left}px"
        style:top="{placement.top}px"
        style:width="{placement.width}px"
        style:height="{placement.height}px"
        style:z-index={placement.layer === "maximized" ? 1001 : 10}
      >
        <div
          class="absolute inset-0 overflow-hidden rounded-md bg-white shadow-sm"
        >
          <webview
            src={BROWSER_BLANK_URL}
            allowpopups
            partition={browserProfilePartition(
              entry.page.target.kind === "url"
                ? entry.page.target.projectRoot
                : undefined,
              entry.page.profileId,
              entry.page.ownerKey,
              entry.page.temporaryId,
            )}
            class="absolute top-0 left-0 flex origin-top-left"
            style:width="{entry.page.viewport.width}px"
            style:height="{entry.page.viewport.height}px"
            style:transform="scale({placement.scale})"
            use:browserGuest={{
              attach: (webContentsId) => {
                nativeSurfaces.attached(key);
                void browserStore.attachSurface(key, webContentsId).catch(settled);
              },
              detach: () => {
                if (nativeSurfaces.isReplacing(key)) return;
                void browserStore.detachSurface(key).catch(settled);
              },
              committed: () => nativeSurfaces.committed(key),
              report: (report) => {
                nativeSurfaces.reported(key, report.loadState);
                void browserStore.reportSurface(key, report).catch(settled);
              },
              crashed: () => guestCrashed(key),
            }}
          ></webview>

          {#if placement.onScreen && !nativeSurfaces.hasPainted(key) && !entry.page.problem}
            <div
              class="absolute inset-0 bg-[var(--card)]"
              role="status"
              aria-label="Loading {entry.page.label}"
            ></div>
          {/if}
        </div>

        {#if placement.onScreen && browserOverlays.snippets.has(key)}
          {@const overlay = browserOverlays.snippets.get(key)}
          {@const blocksSurface = browserOverlays.blocking.has(key)}
          <div
            class="absolute inset-0 z-10"
            class:pointer-events-auto={blocksSurface}
            class:pointer-events-none={!blocksSurface}
          >
            {@render overlay?.(placement.scale)}
          </div>
        {/if}
      </div>
    {/each}
{/if}
