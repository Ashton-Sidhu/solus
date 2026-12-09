<script lang="ts">
  /** Settings → Vault (docs/plans/password-vault.md §10): the credentials that
   *  the machine owner of one host keeps for agents and apps. The items show
   *  names only; a value crosses the connection only for a reveal, a typed
   *  value, or an imported value. */
  import { untrack } from "svelte";
  import { ArrowDown, ArrowUp, Check, Minus, Search, ShieldCheck, ShieldOff, Trash2 } from "@lucide/svelte";
  import type { VaultItem } from "@solus/contracts/vault-items";
  import { vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import { ListBulkAction, ListBulkBar, ListSelection } from "../ui/list-page";
  import { FILTER_CHIP, FILTER_CHIP_COUNT, FILTER_CHIP_OFF, FILTER_CHIP_ON, FILTER_SEARCH_FIELD, FILTER_SEARCH_ICON, FILTER_SEARCH_INPUT, FILTER_SEARCH_KEYCAP } from "../ui/list-page/filter-styles";
  import { RowCard } from "../ui/row-card";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import VaultBulkDeleteDialog from "./VaultBulkDeleteDialog.svelte";
  import VaultDeleteDialog from "./VaultDeleteDialog.svelte";
  import VaultEmpty from "./VaultEmpty.svelte";
  import VaultImportDialog from "./VaultImportDialog.svelte";
  import VaultItemDialog from "./VaultItemDialog.svelte";
  import VaultItemRow from "./VaultItemRow.svelte";
  import VaultItemSheet from "./VaultItemSheet.svelte";
  import VaultLinkDialog from "./VaultLinkDialog.svelte";
  import VaultSources from "./VaultSources.svelte";
  import { VAULT_FILTERS, filterCounts, itemCountText, shownItems, type VaultFilter, type VaultSort } from "./lib/vault-list";

  let { serverId }: { serverId: string } = $props();

  type OpenDialog =
    | { kind: "item"; item: VaultItem | null }
    | { kind: "delete"; item: VaultItem }
    | { kind: "bulk-delete"; items: VaultItem[] }
    | { kind: "link" }
    | { kind: "import"; source: "csv" | "1password" };

  // A dialog stays mounted after it closes, so it can animate out; each open mounts a new one.
  let dialog = $state<{ open: OpenDialog; sequence: number } | null>(null);
  let isDialogOpen = $state(false);
  let sheetItemId = $state<string | null>(null);
  let isSheetOpen = $state(false);

  const vault = $derived(vaultStore.hosts.get(serverId));
  const vaultState = $derived(vault?.value ?? null);

  let query = $state("");
  let filter = $state<VaultFilter>("all");
  let sort = $state<VaultSort>("name");
  let searchEl = $state<HTMLInputElement | null>(null);
  let isBulkBusy = $state(false);
  let bulkError = $state<string | null>(null);
  const selection = new ListSelection();

  const allItems = $derived(vaultState?.items ?? []);
  const counts = $derived(filterCounts(allItems, query));
  const shown = $derived(shownItems(allItems, filter, query, sort));
  const selectedItems = $derived(shown.filter((item) => selection.has(item.id)));
  const allowable = $derived(selectedItems.filter((item) => !item.alwaysAllowAgents));
  const allowed = $derived(selectedItems.filter((item) => item.alwaysAllowAgents));
  const isAllShownSelected = $derived(shown.length > 0 && selectedItems.length === shown.length);
  const sheetItem = $derived(allItems.find((item) => item.id === sheetItemId) ?? null);

  function openSheet(item: VaultItem) {
    sheetItemId = item.id;
    isSheetOpen = true;
  }

  $effect(() => {
    selection.setOrder(shown.map((item) => item.id));
    untrack(() => selection.retainVisible());
  });

  function toggleAllShown() {
    if (isAllShownSelected) selection.clear();
    else selection.selectAllVisible();
  }

  async function setAlwaysAllow(items: VaultItem[], alwaysAllowAgents: boolean) {
    if (isBulkBusy) return;
    isBulkBusy = true;
    bulkError = null;
    const failed = await vaultStore.setAlwaysAllow(serverId, items, alwaysAllowAgents);
    isBulkBusy = false;
    if (failed.length > 0) bulkError = `Could not change ${failed.join(", ")}.`;
    else selection.clear();
  }

  function onListKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || isDialogOpen) return;
    const isTyping = event.target instanceof HTMLElement && (event.target.isContentEditable || !!event.target.closest("input, textarea, select"));
    if (event.key === "/" && !isTyping && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      searchEl?.focus();
      return;
    }
    if (event.key === "Escape" && selection.active) {
      event.preventDefault();
      event.stopPropagation();
      selection.clear();
      return;
    }
    onRowKeydown(event);
  }

  function onRowKeydown(event: KeyboardEvent) {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-selectable-vault-item]") : null;
    const itemId = row?.dataset.selectableVaultItem;
    if (!itemId || event.altKey) return;
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === "a") {
      event.preventDefault();
      event.stopPropagation();
      selection.selectAllVisible();
    } else if (!event.metaKey && !event.ctrlKey && key === "x") {
      event.preventDefault();
      event.stopPropagation();
      selection.toggle(itemId, event);
    }
  }

  $effect(() => {
    const targetServerId = serverId;
    untrack(() => void vaultStore.load(targetServerId));
  });

  function openDialog(open: OpenDialog) {
    dialog = { open, sequence: (dialog?.sequence ?? 0) + 1 };
    isDialogOpen = true;
  }

</script>

{#snippet itemActions()}
  <div class="flex items-center gap-1.5">
    <Button variant="ghost" size="sm" onclick={() => openDialog({ kind: "import", source: "csv" })}>Import CSV</Button>
    <Button variant="outline" size="sm" onclick={() => openDialog({ kind: "item", item: null })}>Add item</Button>
  </div>
{/snippet}

{#if vault?.status === "refused"}
  <p class="text-pretty text-workspace-chrome text-muted-foreground">Only the owner of this host has a vault here.</p>
{:else if !vaultState && vault?.status === "error"}
  <div class="flex flex-col items-start gap-3">
    <p role="alert" class="text-pretty text-workspace-chrome text-destructive">Could not load the vault: {vault.error}</p>
    <Button variant="outline" size="sm" onclick={() => void vaultStore.load(serverId, { force: true })}>Try again</Button>
  </div>
{:else if !vaultState}
  <ContentSkeleton label="Loading the vault" />
{:else}
  {#if vault?.status === "error"}
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <p role="alert" class="text-pretty text-xs text-destructive">Could not load the vault again: {vault.error}</p>
      <Button variant="ghost" size="sm" onclick={() => void vaultStore.load(serverId, { force: true })}>Try again</Button>
    </div>
  {/if}

  {#if allItems.length === 0}
    <VaultEmpty
      {serverId}
      protection={vaultState.protection}
      onePassword={vaultState.onePassword}
      onePasswordApp={vaultState.onePasswordApp}
      onAdd={() => openDialog({ kind: "item", item: null })}
      onLink={() => openDialog({ kind: "link" })}
      onImportFile={() => openDialog({ kind: "import", source: "csv" })}
    />
  {:else}
  <VaultSources
    {serverId}
    vault={vaultState}
    onLink={() => openDialog({ kind: "link" })}
    onImport={() => openDialog({ kind: "import", source: "1password" })}
  />
  <SettingsSection label="Items" description="Agents ask for an item by name, and you choose on the card. An item with “Always allow agents” on needs no card." action={itemActions} plain>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="flex flex-col gap-3 {selection.active ? 'pb-16' : ''}" onkeydown={onListKeydown}>
        <label class="{FILTER_SEARCH_FIELD} flex-none">
          <Search size={14} class={FILTER_SEARCH_ICON} aria-hidden="true" />
          <input bind:this={searchEl} bind:value={query} class={FILTER_SEARCH_INPUT} placeholder="Search {allItems.length} items by name, field, or app" aria-label="Search the vault" />
          {#if query}
            <span class="shrink-0 text-chrome-dense text-muted-foreground tabular-nums">{itemCountText(shown.length, allItems.length)}</span>
          {:else}
            <kbd class="{FILTER_SEARCH_KEYCAP} text-[11px] pointer-coarse:hidden">/</kbd>
          {/if}
        </label>
        <div class="flex min-w-0 flex-wrap items-center gap-1.5 text-workspace-chrome" role="group" aria-label="Show">
          {#each VAULT_FILTERS as option (option.value)}
            <button type="button" class="{FILTER_CHIP} {filter === option.value ? FILTER_CHIP_ON : FILTER_CHIP_OFF}" aria-pressed={filter === option.value} onclick={() => (filter = option.value)}>
              {option.label}<span class={FILTER_CHIP_COUNT}>{counts[option.value]}</span>
            </button>
          {/each}
        </div>
        {#if bulkError}
          <p role="alert" class="text-pretty text-xs text-destructive">{bulkError}</p>
        {/if}
        <RowCard>
          <div class="group flex h-9 items-center gap-3 pr-12 pl-4 text-[10px] font-medium tracking-[0.06em] whitespace-nowrap text-muted-foreground uppercase">
            <button
              type="button"
              class="grid size-4 shrink-0 cursor-pointer place-items-center rounded border-0 transition-opacity {selection.active ? 'bg-primary text-primary-foreground' : 'bg-[var(--wash-3)] text-transparent opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100'}"
              aria-label={isAllShownSelected ? "Deselect all shown items" : "Select all shown items"}
              aria-pressed={isAllShownSelected}
              onclick={toggleAllShown}
            >
              {#if isAllShownSelected}<Check size={12} strokeWidth={3} aria-hidden="true" />{:else}<Minus size={12} strokeWidth={3} aria-hidden="true" />{/if}
            </button>
            <button type="button" class="flex min-w-0 flex-1 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 pl-[1.625rem] text-left {sort === 'name' ? 'text-foreground' : 'hover:text-foreground'}" aria-pressed={sort === "name"} onclick={() => (sort = "name")}>
              Name{#if sort === "name"}<ArrowUp size={12} aria-hidden="true" />{/if}
            </button>
            <span class="w-32 shrink-0 @max-[30rem]/pane:hidden">Used by</span>
            <button type="button" class="flex w-16 shrink-0 cursor-pointer items-center justify-end gap-1 border-0 bg-transparent p-0 @max-[30rem]/pane:hidden {sort === 'updated' ? 'text-foreground' : 'hover:text-foreground'}" aria-pressed={sort === "updated"} onclick={() => (sort = "updated")}>
              Updated{#if sort === "updated"}<ArrowDown size={12} aria-hidden="true" />{/if}
            </button>
          </div>
          {#each shown as item (item.id)}
            <VaultItemRow {serverId} {item} {query} {selection} onOpen={openSheet} onEdit={(target) => openDialog({ kind: "item", item: target })} onDelete={(target) => openDialog({ kind: "delete", item: target })} />
          {:else}
            <div class="flex flex-col items-center gap-2 px-4 py-6 text-center">
              <p class="text-chrome-dense text-muted-foreground">No items match{query ? ` “${query}”` : ""}.</p>
              <Button variant="ghost" size="sm" onclick={() => { query = ""; filter = "all"; searchEl?.focus(); }}>Show all items</Button>
            </div>
          {/each}
        </RowCard>
        {#if !query}
          <p class="px-1 text-chrome-dense text-muted-foreground tabular-nums">{itemCountText(shown.length, allItems.length)}</p>
        {/if}
        {#if selection.active}
          <div class="contents text-chrome-dense">
            <ListBulkBar {selection}>
              {#if allowable.length > 0}
                <ListBulkAction onclick={() => void setAlwaysAllow(allowable, true)}>
                  <ShieldCheck size={14} class="shrink-0" />Always allow
                </ListBulkAction>
              {/if}
              {#if allowed.length > 0}
                <ListBulkAction onclick={() => void setAlwaysAllow(allowed, false)}>
                  <ShieldOff size={14} class="shrink-0" />Ask each time
                </ListBulkAction>
              {/if}
              <span class="h-4 w-px bg-(--solus-container-border) @max-[30rem]/pane:hidden" aria-hidden="true"></span>
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-2 py-1 text-xs font-medium whitespace-nowrap text-[#cf222e] transition-colors duration-100 hover:bg-[#cf222e]/10 disabled:cursor-default disabled:opacity-50 @max-[30rem]/pane:h-9 @max-[30rem]/pane:gap-1.5 @max-[30rem]/pane:px-2.5 @max-[30rem]/pane:text-workspace-chrome [.dark_&]:text-[#f85149] [.dark_&]:hover:bg-[#f85149]/10"
                disabled={isBulkBusy}
                onclick={() => openDialog({ kind: "bulk-delete", items: $state.snapshot(selectedItems) })}
                title="Delete the selected items"
              >
                <Trash2 size={14} class="shrink-0" />Delete
              </button>
            </ListBulkBar>
          </div>
        {/if}
      </div>
  </SettingsSection>
  {/if}

{/if}

{#if dialog}
  {#key dialog.sequence}
    {@const open = dialog.open}
    {#if open.kind === "item"}
      <VaultItemDialog bind:isOpen={isDialogOpen} {serverId} item={open.item} />
    {:else if open.kind === "delete"}
      <VaultDeleteDialog bind:isOpen={isDialogOpen} {serverId} item={open.item} />
    {:else if open.kind === "bulk-delete"}
      <VaultBulkDeleteDialog bind:isOpen={isDialogOpen} {serverId} items={open.items} onDeleted={() => selection.clear()} />
    {:else if open.kind === "link"}
      <VaultLinkDialog bind:isOpen={isDialogOpen} {serverId} items={vaultState?.items ?? []} />
    {:else}
      <VaultImportDialog bind:isOpen={isDialogOpen} {serverId} source={open.source} />
    {/if}
  {/key}
{/if}

{#if sheetItem && vaultState}
  {#key sheetItem.id}
    <VaultItemSheet
      bind:isOpen={isSheetOpen}
      {serverId}
      item={sheetItem}
      protection={vaultState.protection}
      onEdit={(target) => openDialog({ kind: "item", item: target })}
      onDelete={(target) => openDialog({ kind: "delete", item: target })}
    />
  {/key}
{/if}
