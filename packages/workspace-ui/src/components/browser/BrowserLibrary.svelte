<script lang="ts">
  import { Bookmark, Pencil, Star, Trash2 } from "@lucide/svelte";
  import { pageBookmark, type Bookmark as SavedPage, type LibraryAction, type LibraryCollection, type LibraryItem } from "@solus/contracts/browser-library";
  import { LibraryStore, type LibraryLocation } from "../../contexts/browser/library.store.svelte";
  import * as Popover from "../ui/popover";

  let { location, page, onOpen }: {
    location: LibraryLocation;
    page?: { title: string; url: string };
    onOpen: (url: string) => void;
  } = $props();

  const library = new LibraryStore();
  let open = $state(false);
  let query = $state("");
  let collection = $state<LibraryCollection>();
  let offset = $state(0);
  let draft = $state<SavedPage>();
  let previous = $state<Extract<LibraryAction, { kind: "save" }>["previous"]>();
  let destination = $state<"personal" | "project">("personal");
  let confirming = $state(false);
  let importing = $state(false);
  let source = $state("");
  async function importFile(file?: File) {
    if (!file) return;
    if (file.size > 1024 * 1024) {
      library.sourceError = "Select a bookmark file up to 1 MB.";
      return;
    }
    try {
      await library.importFrom(location.serverId, { kind: "html", html: await file.text() });
    } catch {
      library.sourceError = "Could not read the selected file.";
    }
  }
  const choices = $derived<LibraryCollection[]>(location.projectId ? ["project", "personal", "imported", "history", "closed"] : ["personal", "imported", "history", "closed"]);

  $effect(() => {
    if (open) return library.watch(location.serverId);
    draft = undefined;
    importing = false;
    source = "";
    confirming = false;
    query = "";
    offset = 0;
  });

  $effect(() => {
    if (!open) return;
    const scope = location, text = query, group = collection, start = offset;
    library.revision;
    const timer = setTimeout(() => void library.load(scope, text, group, start), text ? 120 : 0);
    return () => clearTimeout(timer);
  });

  async function change(action: LibraryAction) {
    await library.load(location, query, collection, offset, action);
    if (library.error) return;
    draft = undefined;
    confirming = false;
    if (action.kind === "save") {
      collection = action.collection;
      query = "";
    }
    offset = 0;
  }

  function edit(item: LibraryItem) {
    destination = item.collection === "project" ? "project" : "personal";
    previous = { collection: destination, url: item.url };
    draft = { url: item.url, title: item.title, favorite: item.favorite, folder: item.folder, description: item.description };
  }

  export function history() {
    collection = "history";
    draft = undefined;
    open = true;
  }

  export function bookmark() {
    open = true;
    destination = location.projectId ? "project" : "personal";
    previous = undefined;
    if (page) draft = pageBookmark(page.url, page.title);
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) hover:bg-[var(--wash-2)]" aria-label="Bookmarks and history" title="Bookmarks and history">
    <Bookmark class="size-4" />
  </Popover.Trigger>
  <Popover.Content align="end" sideOffset={6} class="text-workspace-chrome max-h-[min(32rem,70vh)] w-[min(26rem,90vw)] overflow-y-auto p-3">
    {#if importing}
      <div class="flex flex-col gap-3">
        <div class="flex items-center justify-between"><strong>Import and sync</strong><button onclick={() => importing = false}>Back</button></div>
        {#if library.sources?.mirror}
          {@const mirror = library.sources.mirror}
          <p>Syncing {mirror.label} · {new Date(mirror.updatedAt).toLocaleString()}</p>
          <div class="flex justify-between">
            <button disabled={library.importing} onclick={() => library.importFrom(location.serverId, { kind: "import", sourceId: mirror.id, mirror: true })}>Refresh</button>
            <button disabled={library.importing} onclick={() => library.importFrom(location.serverId, { kind: "disconnect" })}>Disconnect and remove copy</button>
          </div>
        {/if}
        {#if library.sources?.sources.length}
          <select class="rounded-lg bg-[var(--wash-1)] p-2" aria-label="Browser profile" bind:value={source}>
            <option value="">Select a profile on this host</option>
            {#each library.sources.sources as candidate}<option value={candidate.id}>{candidate.label}</option>{/each}
          </select>
          <button disabled={!source || library.importing} class="rounded-lg bg-[var(--wash-2)] p-2 disabled:opacity-40" onclick={() => library.importFrom(location.serverId, { kind: "import", sourceId: source, mirror: false })}>Copy to personal bookmarks</button>
          {#if !library.sources.mirror}
            <button disabled={!source || library.importing} class="rounded-lg bg-[var(--wash-2)] p-2 disabled:opacity-40" onclick={() => library.importFrom(location.serverId, { kind: "import", sourceId: source, mirror: true })}>Keep a read-only copy in sync</button>
          {/if}
        {:else if library.sources}<p>No supported browser profiles found on this host.</p>{/if}
        <label class="flex flex-col gap-1">Import bookmarks from HTML
          <input type="file" accept=".html,.htm" disabled={library.importing} onchange={(event) => importFile(event.currentTarget.files?.[0])} />
        </label>
        {#if library.importing}<p>Reading bookmarks…</p>{:else if library.sources?.imported !== undefined}<p>{library.sources.imported} bookmarks imported.</p>{/if}
        {#if library.sourceError || library.sources?.warning}<p role="alert">{library.sourceError || library.sources?.warning}</p>{/if}
      </div>
    {:else if draft}
      <form class="flex flex-col gap-3" onsubmit={(event) => { event.preventDefault(); if (draft) void change({ ...draft, previous, kind: "save", collection: destination }); }}>
        <strong>Save bookmark</strong>
        <input required maxlength="512" aria-label="Title" placeholder="Title" class="rounded-lg bg-[var(--wash-1)] p-2" bind:value={draft.title} />
        <input required type="url" maxlength="4096" aria-label="Address" class="rounded-lg bg-[var(--wash-1)] p-2" bind:value={draft.url} />
        <select class="rounded-lg bg-[var(--wash-1)] p-2" bind:value={destination} aria-label="Collection">
          {#if location.projectId}<option value="project">Project</option>{/if}
          <option value="personal">Personal</option>
        </select>
        <input maxlength="256" aria-label="Folder" placeholder="Folder, e.g. Work/Design" class="rounded-lg bg-[var(--wash-1)] p-2" bind:value={draft.folder} />
        <input maxlength="1024" aria-label="Description" placeholder="Description" class="rounded-lg bg-[var(--wash-1)] p-2" bind:value={draft.description} />
        <label class="flex items-center gap-2"><input type="checkbox" bind:checked={draft.favorite} />Favorite</label>
        <div class="flex justify-end gap-4"><button type="button" onclick={() => draft = undefined}>Cancel</button><button class="rounded-lg bg-[var(--wash-2)] px-3 py-1.5 font-medium" disabled={library.loading}>Save</button></div>
      </form>
    {:else}
      <div class="mb-3 flex items-center justify-between">
        <strong>Bookmarks and history</strong>
        {#if page}<button class="rounded-lg bg-[var(--wash-2)] px-2 py-1" onclick={bookmark}>Bookmark page</button>{/if}
      </div>
      <div class="mb-2 flex gap-2">
        <input class="min-w-0 flex-1 rounded-lg bg-[var(--wash-1)] p-2" aria-label="Search bookmarks and history" placeholder="Search" bind:value={query} oninput={() => offset = 0} />
        <select aria-label="Collection" class="rounded-lg bg-[var(--wash-1)] px-2 capitalize" bind:value={collection} onchange={() => { offset = 0; confirming = false; }}>
          <option value={undefined}>All</option>
          {#each choices as group}<option value={group}>{group === "closed" ? "Recently closed" : group}</option>{/each}
        </select>
      </div>
      {#each library.result.items as item}
        <div class="flex items-center gap-2 rounded-lg px-2 hover:bg-[var(--wash-1)]">
          {#if item.favorite}<Star class="size-3.5 shrink-0" />{/if}
          <button class="min-w-0 flex-1 py-2 text-left" title={item.url} onclick={() => { open = false; onOpen(item.url); }}>
            <span class="block truncate">{item.title}</span>
            <span class="text-chrome-dense block truncate text-(--solus-text-secondary)">{item.folder || item.collection} · {item.url}</span>
          </button>
          {#if item.collection === "personal" || item.collection === "project"}
            <button aria-label="Edit bookmark" onclick={() => edit(item)}><Pencil class="size-3.5" /></button>
          {/if}
          {#if item.collection !== "imported"}
            <button aria-label="Remove {item.title}" onclick={() => change({ kind: "remove", collection: item.collection, url: item.url })}><Trash2 class="size-3.5" /></button>
          {/if}
        </div>
      {:else}
        <p class="p-3 text-(--solus-text-secondary)">{library.loading ? "Loading…" : "No matching pages"}</p>
      {/each}
      <div class="mt-2 flex flex-wrap justify-end gap-3">
        <button onclick={() => { importing = true; void library.importFrom(location.serverId, { kind: "list" }); }}>Import and sync</button>
        {#if collection && collection !== "history" && collection !== "closed"}
          <button onclick={() => collection && library.exportBookmarks(location, collection)}>Export HTML</button>
        {/if}
        {#if collection === "history" || collection === "closed"}
          <button class="mr-auto" onclick={() => confirming ? change({ kind: "clearHistory" }) : confirming = true}>{confirming ? "Clear all history and closed tabs?" : "Clear history"}</button>
        {/if}
        {#if offset}<button onclick={() => offset -= 40}>Previous</button>{/if}
        {#if library.result.more}<button onclick={() => offset += 40}>Next</button>{/if}
      </div>
    {/if}
    {#if library.error}<p role="alert" class="mt-2">{library.error}</p>{/if}
  </Popover.Content>
</Popover.Root>
