<script lang="ts">
  /** Links a 1Password item (docs/plans/password-vault.md §5.2): a searchable
   *  list of the account's items (titles only, no values), then a name for the
   *  vault item. The list is read once for each open of the dialog. */
  import { onMount } from "svelte";
  import { ArrowLeft } from "@lucide/svelte";
  import type { OnePasswordItemSummary, VaultItem } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import * as Command from "../ui/command";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import { Input } from "../ui/input";
  import { MenuSearch } from "../ui/menu";
  import VaultDialog from "./VaultDialog.svelte";
  import { filterOnePasswordItems, onePasswordItemDetail } from "./lib/vault-copy";

  interface Props {
    isOpen: boolean;
    serverId: string;
    /** The vault items now, to name the one that links a 1Password item. */
    items: VaultItem[];
  }

  let { isOpen = $bindable(), serverId, items }: Props = $props();

  let choices = $state<OnePasswordItemSummary[] | null>(null);
  let loadError = $state<string | null>(null);
  let query = $state("");
  let chosen = $state<OnePasswordItemSummary | null>(null);
  let name = $state("");
  let error = $state<string | null>(null);
  let isSaving = $state(false);

  const shown = $derived(choices ? filterOnePasswordItems(choices, query) : []);

  async function load() {
    loadError = null;
    try {
      choices = await vaultStore.onePasswordItems(serverId);
    } catch (cause) {
      loadError = errorText(cause);
    }
  }
  onMount(() => void load());

  function linkedName(choice: OnePasswordItemSummary): string | null {
    if (!choice.linkedItemId) return null;
    return items.find((item) => item.id === choice.linkedItemId)?.name ?? "another item";
  }

  function choose(choice: OnePasswordItemSummary) {
    if (choice.linkedItemId) return;
    chosen = choice;
    name = choice.title;
    error = null;
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!chosen || isSaving) return;
    if (!name.trim()) {
      error = "Enter a name.";
      return;
    }
    isSaving = true;
    error = null;
    try {
      const saved = await vaultStore.save(serverId, { name: name.trim(), link: { vaultId: chosen.vaultId, itemId: chosen.itemId } });
      vaultStore.showSaved(serverId, saved);
      isOpen = false;
    } catch (cause) {
      error = errorText(cause);
    } finally {
      isSaving = false;
    }
  }
</script>

<VaultDialog bind:isOpen wide title="Link a 1Password item" description="The value stays in 1Password. This host reads it each time an agent or app uses the item.">
  {#if chosen}
    <form class="flex flex-col gap-4" onsubmit={submit}>
      <p class="text-pretty text-muted-foreground">
        <span class="text-foreground">{chosen.title}</span>{#if onePasswordItemDetail(chosen)} · {onePasswordItemDetail(chosen)}{/if}
      </p>
      <label class="flex flex-col gap-1.5">
        <span class="font-medium text-foreground">Name in the vault</span>
        <Input bind:value={name} autofocus autocomplete="off" spellcheck={false} maxlength={100} />
      </label>
      {#if error}
        <p role="alert" class="text-pretty text-xs text-destructive">{error}</p>
      {/if}
      <div class="flex justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onclick={() => (chosen = null)}><ArrowLeft size={14} />Back</Button>
        <Button type="submit" size="sm" disabled={isSaving}>{isSaving ? "Linking…" : "Link item"}</Button>
      </div>
    </form>
  {:else}
    <div class="overflow-hidden rounded-xl border border-border">
      <Command.Root shouldFilter={false} label="1Password items">
        <MenuSearch bind:value={query} placeholder="Search 1Password items" />
        <Command.List class="max-h-[min(22rem,calc(100dvh-16rem))] overflow-y-auto p-1.5">
          {#if loadError}
            <div class="flex flex-col items-start gap-2 px-2.5 py-2">
              <p role="alert" class="text-pretty text-xs text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onclick={() => void load()}>Try again</Button>
            </div>
          {:else if !choices}
            <ContentSkeleton label="Loading 1Password items" />
          {:else}
            {#each shown as choice (`${choice.vaultId}/${choice.itemId}`)}
              {@const linkedAs = linkedName(choice)}
              <Command.Item value="{choice.vaultId}/{choice.itemId}" disabled={!!linkedAs} onSelect={() => choose(choice)}>
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="truncate text-foreground">{choice.title}</span>
                  <span class="truncate text-xs text-muted-foreground">{onePasswordItemDetail(choice)}</span>
                </span>
                {#if linkedAs}
                  <span class="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">Linked as {linkedAs}</span>
                {/if}
              </Command.Item>
            {:else}
              <p class="px-2.5 py-3 text-center text-xs text-muted-foreground">
                {query ? "No items match" : "This 1Password account has no items that Solus can read."}
              </p>
            {/each}
          {/if}
        </Command.List>
      </Command.Root>
    </div>
  {/if}
</VaultDialog>
