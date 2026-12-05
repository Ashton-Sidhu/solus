<script lang="ts">
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { FileUp } from "@lucide/svelte";
  import { csvImportRows, importResultText, initialImportSelection, onePasswordImportRows, parseCsvFile, VaultImportError, type ImportRow, type ParsedVaultFile } from "@solus/client-core/vault-import";
  import type { OnePasswordItemSummary, VaultImportResult } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import { Checkbox } from "../ui/checkbox";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import VaultDialog from "./VaultDialog.svelte";
  import { chosenEntries, importGroups } from "./lib/vault-import-selection";

  interface Props {
    isOpen: boolean;
    serverId: string;
    source: "csv" | "1password";
  }

  let { isOpen = $bindable(), serverId, source }: Props = $props();

  type Loaded =
    | { source: "csv"; label: string; file: ParsedVaultFile; rows: ImportRow[] }
    | { source: "1password"; label: string; items: OnePasswordItemSummary[]; rows: ImportRow[] };

  let fileInput = $state<HTMLInputElement | null>(null);
  let loaded = $state<Loaded | null>(null);
  let isLoading = $state(false);
  const selected = new SvelteSet<number>();
  let error = $state<string | null>(null);
  let sent = $state<number | null>(null);
  let result = $state<string | null>(null);

  const groups = $derived(loaded ? importGroups(loaded.rows) : []);
  const isImporting = $derived(sent !== null && result === null);

  function show(next: Loaded) {
    loaded = next;
    selected.clear();
    for (const index of initialImportSelection(next.rows)) selected.add(index);
  }

  async function loadOnePassword() {
    isLoading = true;
    error = null;
    try {
      const items = await vaultStore.onePasswordItems(serverId);
      show({ source: "1password", label: "1Password", items, rows: onePasswordImportRows(items) });
    } catch (cause) {
      error = errorText(cause);
    } finally {
      isLoading = false;
    }
  }

  onMount(() => {
    if (source === "1password") void loadOnePassword();
  });

  async function readFile(event: Event & { currentTarget: HTMLInputElement }) {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!picked) return;
    error = null;
    result = null;
    sent = null;
    try {
      const file = parseCsvFile(await picked.text());
      show({ source: "csv", label: picked.name, file, rows: csvImportRows(file.items) });
    } catch (cause) {
      loaded = null;
      error = cause instanceof VaultImportError ? cause.message : "Solus cannot read this file.";
    }
  }

  function setChecked(index: number, checked: boolean) {
    if (checked) selected.add(index);
    else selected.delete(index);
  }

  function setGroupChecked(indexes: number[], checked: boolean) {
    for (const index of indexes) setChecked(index, checked);
  }

  function runImport(target: Loaded): Promise<VaultImportResult> {
    const onProgress = (count: number) => (sent = count);
    if (target.source === "csv") return vaultStore.importCsv(serverId, chosenEntries(target.file.items, selected), onProgress);
    const refs = chosenEntries(target.items, selected).map((item) => ({ vaultId: item.vaultId, itemId: item.itemId }));
    return vaultStore.importOnePassword(serverId, refs, onProgress);
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!loaded || isImporting) return;
    if (selected.size === 0) {
      error = "Choose at least one item.";
      return;
    }
    error = null;
    sent = 0;
    try {
      result = importResultText(await runImport(loaded));
    } catch (cause) {
      error = `${errorText(cause)}${sent ? ` ${sent} items were read before the stop.` : ""}`;
      sent = null;
    }
  }
</script>

<VaultDialog
  bind:isOpen
  wide
  title={source === "1password" ? "Import from 1Password" : "Import a CSV file"}
  description={source === "1password"
    ? "The host reads the items you choose from 1Password and keeps a copy of their values. Later changes in 1Password do not change the copy: link an item to keep it current."
    : "Choose a CSV export from a password manager. Solus reads the file on this device and sends only the items you choose."}
>
  {#if source === "csv"}
    <input bind:this={fileInput} type="file" accept=".csv,text/csv" class="sr-only" tabindex="-1" aria-hidden="true" onchange={readFile} />
  {/if}

  {#if result}
    <p role="status" class="text-pretty text-foreground">{result}</p>
    <div class="flex justify-end gap-2">
      <Button size="sm" data-dialog-start onclick={() => (isOpen = false)}>Done</Button>
    </div>
  {:else if !loaded}
    <div class="flex flex-col items-start gap-3">
      {#if source === "csv"}
        <Button variant="outline" size="sm" data-dialog-start onclick={() => fileInput?.click()}><FileUp size={14} />Choose a file</Button>
      {:else if isLoading}
        <ContentSkeleton label="Reading 1Password" />
      {:else if error}
        <Button variant="outline" size="sm" data-dialog-start onclick={() => void loadOnePassword()}>Try again</Button>
      {/if}
      {#if source === "1password"}
        <p class="text-pretty text-xs text-muted-foreground">One-time password codes are not imported. Link the item to use its codes.</p>
      {/if}
      {#if error}
        <p role="alert" class="text-pretty text-xs text-destructive">{error}</p>
      {/if}
    </div>
  {:else if loaded.rows.length === 0}
    <p class="text-pretty text-muted-foreground">
      {loaded.source === "1password" ? "1Password gives no items. Give the service account access to a 1Password vault." : "This file has no items with a value to keep."}
    </p>
    <div class="flex justify-end gap-2">
      <Button size="sm" data-dialog-start onclick={() => (isOpen = false)}>Close</Button>
    </div>
  {:else}
    <form class="flex flex-col gap-4" onsubmit={submit}>
      <div class="flex min-w-0 items-center justify-between gap-3">
        <p class="min-w-0 truncate text-muted-foreground">
          <span class="text-foreground">{loaded.label}</span> · {selected.size} of {loaded.rows.length} chosen{#if loaded.source === "csv" && loaded.file.skipped > 0} · {loaded.file.skipped} skipped, with no value to keep{/if}
        </p>
        {#if loaded.source === "csv"}
          <Button type="button" variant="ghost" size="sm" class="shrink-0" disabled={isImporting} onclick={() => fileInput?.click()}>Other file</Button>
        {/if}
      </div>

      <div class="flex max-h-[min(22rem,calc(100dvh-18rem))] flex-col gap-3 overflow-y-auto rounded-xl border border-border p-3">
        {#each groups as group (group.label)}
          {@const checkedCount = group.indexes.filter((index) => selected.has(index)).length}
          <fieldset class="flex flex-col gap-1">
            <legend class="sr-only">{group.label}</legend>
            <label class="flex cursor-pointer items-center gap-2 py-1 font-medium text-foreground">
              <Checkbox
                checked={checkedCount === group.indexes.length}
                indeterminate={checkedCount > 0 && checkedCount < group.indexes.length}
                disabled={isImporting}
                onCheckedChange={(checked) => setGroupChecked(group.indexes, checked)}
                aria-label="All of {group.label}"
              />
              <span class="truncate">{group.label}</span>
              <span class="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">{group.indexes.length}</span>
            </label>
            {#each group.indexes as index (index)}
              {@const row = loaded.rows[index]!}
              <label class="flex min-w-0 cursor-pointer items-center gap-2 py-0.5 pl-6">
                <Checkbox checked={selected.has(index)} disabled={isImporting} onCheckedChange={(checked) => setChecked(index, checked)} />
                <span class="min-w-0 truncate text-foreground">{row.name}</span>
                <span class="min-w-0 shrink truncate text-xs text-muted-foreground">{row.detail}</span>
              </label>
            {/each}
          </fieldset>
        {/each}
      </div>

      {#if isImporting}
        <p role="status" class="text-muted-foreground">Importing… {sent} of {selected.size}</p>
      {/if}
      {#if source === "1password"}
        <p class="text-pretty text-xs text-muted-foreground">One-time password codes are not imported. Link the item to use its codes.</p>
      {/if}
      {#if error}
        <p role="alert" class="text-pretty text-xs text-destructive">{error}</p>
      {/if}
      <div class="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={isImporting} onclick={() => (isOpen = false)}>Cancel</Button>
        <Button type="submit" size="sm" disabled={isImporting || selected.size === 0}>
          Import {selected.size} {selected.size === 1 ? "item" : "items"}
        </Button>
      </div>
    </form>
  {/if}
</VaultDialog>
