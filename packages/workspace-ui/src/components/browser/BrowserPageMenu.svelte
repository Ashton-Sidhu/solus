<script lang="ts">
  import { Bookmark, Download, Ellipsis, EyeOff, KeyRound, RotateCcw, Search, SlidersHorizontal, ZoomIn, ZoomOut } from "@lucide/svelte";
  import { browserZoomOf, stepBrowserZoom, type BrowserPage } from "@solus/contracts/browser-types";
  import { loginOrigin } from "@solus/contracts/browser-passwords";
  import { downloadSizeLabel } from "@solus/client-core/browser-page-requests";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { toasts } from "../../lib/toasts";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import * as Popover from "../ui/popover";
  import type { LibraryLocation } from "../../contexts/browser/library.store.svelte";
  import BrowserLibrary from "./BrowserLibrary.svelte";
  import BrowserSite from "./BrowserSite.svelte";
  import BrowserPasswords from "./BrowserPasswords.svelte";
  import * as TooltipUI from "../ui/tooltip";


  interface Props {
    location: LibraryLocation;
    onOpen: (url: string) => void;
    temporary?: boolean;
    library?: BrowserLibrary;
    active?: {
      pageKey: string;
      page: BrowserPage;
      secure: boolean;
      copyPage: (temporary: boolean) => void;
      find: () => void;
    };
  }

  let { location, onOpen, temporary = $bindable(false), library = $bindable(), active }: Props = $props();
  let trigger = $state<HTMLButtonElement | null>(null);
  let libraryOpen = $state(false);
  let passwordsOpen = $state(false);
  let siteOpen = $state(false);
  let focusAfterClose: (() => void) | undefined;
  const origin = $derived(active && loginOrigin(active.page.url));
  const zoom = $derived(active ? browserZoomOf(active.page) : 1);
  const zoomLabel = $derived(`${Math.round(zoom * 100)}%`);
  const downloads = $derived([...(active?.page.downloads ?? [])].reverse());

  function act(label: string, work: () => Promise<void>) {
    void work().catch((error: Error) => toasts.error(label, { description: error.message }));
  }
  function setZoom(next: number) {
    if (!active) return;
    const { pageKey } = active;
    act("Couldn't zoom the page", () => browserStore.setZoom(pageKey, next));
  }
</script>

{#if zoom !== 1}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="text-workspace-chrome flex h-6.5 shrink-0 items-center rounded-full px-2 text-(--solus-text-secondary) tabular-nums transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary)"
          aria-label="Zoom {zoomLabel}. Reset to 100%."
          onclick={() => setZoom(1)}
        >
          {zoomLabel}
        </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content side="bottom" value="Reset zoom to 100%" />
  </TooltipUI.Root>
{/if}

<DropdownMenu.Root>
  <DropdownMenu.Trigger bind:ref={trigger}>
    {#snippet child({ props })}
      <button
        {...props}
        type="button"
        class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) transition-colors hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) aria-expanded:bg-[var(--wash-2)] aria-expanded:text-(--solus-text-primary)"
        aria-label="More page controls"
      >
        <Ellipsis class="size-3.5" />
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content
    side="bottom"
    align="end"
    sideOffset={6}
    class="w-[min(16rem,calc(100vw-2rem))]"
    onCloseAutoFocus={(event) => {
      if (libraryOpen || passwordsOpen || siteOpen || focusAfterClose) event.preventDefault();
      focusAfterClose?.();
      focusAfterClose = undefined;
    }}
  >
    {#if !active}
      <DropdownMenu.CheckboxItem
        bind:checked={temporary}
        onSelect={() => { focusAfterClose = () => trigger?.form?.querySelector("input")?.focus(); }}
      >
        <EyeOff class="size-3.5" />
        Private
      </DropdownMenu.CheckboxItem>
    {/if}
    <DropdownMenu.Item onSelect={() => { libraryOpen = true; }}>
      <Bookmark class="size-3.5" />
      Bookmarks and history
    </DropdownMenu.Item>
    {#if active}
      {@const { pageKey, page, copyPage, find } = active}
      <DropdownMenu.Item onSelect={() => { focusAfterClose = find; }}>
        <Search class="size-3.5" />
        Find in page
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => { siteOpen = true; }}>
        <SlidersHorizontal class="size-3.5" />
        Site permissions
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => act("Couldn't reload the page", () => browserStore.navigate(pageKey, { kind: "reload", ignoreCache: true }))}>
        <RotateCcw class="size-3.5" />
        Hard reload
      </DropdownMenu.Item>
      {#if !page.temporaryId && origin}
        <DropdownMenu.Item onSelect={() => { passwordsOpen = true; }}>
          <KeyRound class="size-3.5" />
          Passwords
        </DropdownMenu.Item>
      {/if}
      <DropdownMenu.Separator />
      <DropdownMenu.Item onSelect={() => copyPage(!!page.temporaryId)}>Duplicate tab</DropdownMenu.Item>
      {#if !page.temporaryId}<DropdownMenu.Item onSelect={() => copyPage(true)}>Open in a private tab</DropdownMenu.Item>{/if}
      <DropdownMenu.Separator />
      <DropdownMenu.Label>Zoom {zoomLabel}</DropdownMenu.Label>
      <DropdownMenu.Item disabled={stepBrowserZoom(zoom, 1) === zoom} closeOnSelect={false} onSelect={() => setZoom(stepBrowserZoom(zoom, 1))}>
        <ZoomIn class="size-3.5" />
        Zoom in
      </DropdownMenu.Item>
      <DropdownMenu.Item disabled={stepBrowserZoom(zoom, -1) === zoom} closeOnSelect={false} onSelect={() => setZoom(stepBrowserZoom(zoom, -1))}>
        <ZoomOut class="size-3.5" />
        Zoom out
      </DropdownMenu.Item>
      <DropdownMenu.Item disabled={zoom === 1} onSelect={() => setZoom(1)}>Actual size</DropdownMenu.Item>
      {#if downloads.length > 0}
        <DropdownMenu.Separator />
        <DropdownMenu.Label>Downloads</DropdownMenu.Label>
        {#each downloads as download (download.downloadId)}
          <DropdownMenu.Item onSelect={() => void browserStore.saveDownload(pageKey, download)}>
            <Download class="size-3.5" />
            <span class="min-w-0 flex-1 truncate">{download.fileName}</span>
            <span class="shrink-0 text-(--solus-text-tertiary) tabular-nums">{downloadSizeLabel(download.sizeBytes)}</span>
          </DropdownMenu.Item>
        {/each}
      {/if}
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>

{#if trigger}
  <BrowserLibrary bind:this={library} bind:open={libraryOpen} anchor={trigger} {location} page={active?.page} {onOpen} />
{/if}

{#if active && trigger}
  <Popover.Root bind:open={siteOpen}>
    <Popover.Content
      customAnchor={trigger}
      align="end"
      aria-label="Site permissions"
      class="text-workspace-chrome w-[min(20rem,90vw)] p-3"
      onCloseAutoFocus={(event) => { event.preventDefault(); trigger?.focus(); }}
    >
      {#key active.page.url}
        <BrowserSite pageKey={active.pageKey} secure={active.secure} />
      {/key}
    </Popover.Content>
  </Popover.Root>
{/if}

{#if active && !active.page.temporaryId && origin && trigger}
  <Popover.Root bind:open={passwordsOpen}>
    <Popover.Content
      customAnchor={trigger}
      align="end"
      aria-label="Passwords"
      class="text-workspace-chrome max-h-[70vh] w-[min(23rem,90vw)] overflow-y-auto p-3"
      onCloseAutoFocus={(event) => { event.preventDefault(); trigger?.focus(); }}
    >
      <BrowserPasswords pageKey={active.pageKey} serverId={location.serverId} {origin} />
    </Popover.Content>
  </Popover.Root>
{/if}
