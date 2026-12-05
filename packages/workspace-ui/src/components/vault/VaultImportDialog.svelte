<script lang="ts">
  /** Imports a `.1pux` or CSV file (docs/plans/password-vault.md §5.3). The
   *  client reads and parses the file; only the checked items go to the host,
   *  in batches. The file itself never goes to the host. */
  import { SvelteSet } from "svelte/reactivity";
  import { FileUp } from "@lucide/svelte";
  import { parseVaultFile, VaultImportError, type ParsedVaultFile } from "@solus/client-core/vault-import";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import { Checkbox } from "../ui/checkbox";
  import VaultDialog from "./VaultDialog.svelte";
  import { chosenItems, defaultSelection, importGroups, importResultText } from "./lib/vault-import-selection";

  interface Props {
    isOpen: boolean;
    serverId: string;
  }

  let { isOpen = $bindable(), serverId }: Props = $props();

  let fileInput = $state<HTMLInputElement | null>(null);
  let file = $state<{ name: string; parsed: ParsedVaultFile } | null>(null);
  const selected = new SvelteSet<number>();
  let error = $state<string | null>(null);
  let sent = $state<number | null>(null);
  let result = $state<string | null>(null);

  const groups = $derived(file ? importGroups(file.parsed.items) : []);
  const isImporting = $derived(sent !== null && result === null);

  async function readFile(event: Event & { currentTarget: HTMLInputElement }) {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!picked) return;
    error = null;
    result = null;
    sent = null;
    try {
      const parsed = parseVaultFile(new Uint8Array(await picked.arrayBuffer()));
      file = { name: picked.name, parsed };
      selected.clear();
      for (const index of defaultSelection(parsed.items)) selected.add(index);
    } catch (cause) {
      file = null;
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

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!file || isImporting) return;
    const items = chosenItems(file.parsed.items, selected);
    if (items.length === 0) {
      error = "Choose at least one item.";
      return;
    }
    error = null;
    sent = 0;
    try {
      const total = await vaultStore.import(serverId, file.parsed.source, items, (count) => (sent = count));
      result = importResultText(total);
    } catch (cause) {
      error = `${errorText(cause)}${sent ? ` ${sent} items were imported before the stop.` : ""}`;
      sent = null;
    }
  }
</script>

<VaultDialog bind:isOpen wide title="Import items" description="Choose a 1Password export (.1pux) or a CSV export from a password manager. Solus reads the file on this device and sends only the items you choose.">
  <input bind:this={fileInput} type="file" accept=".1pux,.csv" class="sr-only" tabindex="-1" aria-hidden="true" onchange={readFile} />

  {#if result}
    <p role="status" class="text-pretty text-foreground">{result}</p>
    <div class="flex justify-end gap-2">
      <Button size="sm" data-dialog-start onclick={() => (isOpen = false)}>Done</Button>
    </div>
  {:else if !file}
    <div class="flex flex-col items-start gap-3">
      <Button variant="outline" size="sm" data-dialog-start onclick={() => fileInput?.click()}><FileUp size={14} />Choose a file</Button>
      <p class="text-pretty text-xs text-muted-foreground">One-time password codes are not imported. Link the item from 1Password to use its codes.</p>
      {#if error}
        <p role="alert" class="text-pretty text-xs text-destructive">{error}</p>
      {/if}
    </div>
  {:else}
    <form class="flex flex-col gap-4" onsubmit={submit}>
      <div class="flex min-w-0 items-center justify-between gap-3">
        <p class="min-w-0 truncate text-muted-foreground">
          <span class="text-foreground">{file.name}</span> · {selected.size} of {file.parsed.items.length} chosen{#if file.parsed.skipped > 0} · {file.parsed.skipped} skipped, with no value to keep{/if}
        </p>
        <Button type="button" variant="ghost" size="sm" class="shrink-0" disabled={isImporting} onclick={() => fileInput?.click()}>Other file</Button>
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
              {@const item = file.parsed.items[index]!}
              <label class="flex min-w-0 cursor-pointer items-center gap-2 py-0.5 pl-6">
                <Checkbox checked={selected.has(index)} disabled={isImporting} onCheckedChange={(checked) => setChecked(index, checked)} />
                <span class="min-w-0 truncate text-foreground">{item.name}</span>
                <span class="min-w-0 shrink truncate text-xs text-muted-foreground">
                  {item.fields.map((field) => field.name).join(" · ")}{#if item.archived} · archived{/if}
                </span>
              </label>
            {/each}
          </fieldset>
        {/each}
      </div>

      {#if isImporting}
        <p role="status" class="text-muted-foreground">Importing… {sent} of {selected.size}</p>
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
