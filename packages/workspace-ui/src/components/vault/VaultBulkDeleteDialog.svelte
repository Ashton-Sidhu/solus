<script lang="ts">
  import type { VaultItem } from "@solus/contracts/vault-items";
  import { vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import VaultDialog from "./VaultDialog.svelte";
  import { bulkDeleteParts } from "./lib/vault-list";

  interface Props {
    isOpen: boolean;
    serverId: string;
    items: VaultItem[];
    onDeleted: () => void;
  }

  let { isOpen = $bindable(), serverId, items, onDeleted }: Props = $props();

  let failedNames = $state<string[]>([]);
  let isDeleting = $state(false);
  const parts = $derived(bulkDeleteParts(items));
  const noun = $derived(parts.deletable.length === 1 ? "item" : "items");

  async function confirm(event: SubmitEvent) {
    event.preventDefault();
    if (isDeleting || parts.deletable.length === 0) return;
    isDeleting = true;
    failedNames = await vaultStore.deleteMany(serverId, parts.deletable);
    isDeleting = false;
    onDeleted();
    if (failedNames.length === 0) isOpen = false;
  }
</script>

<VaultDialog
  bind:isOpen
  wide
  title={parts.deletable.length > 0 ? `Delete ${parts.deletable.length} ${noun}?` : "No items to delete"}
  description="Solus deletes saved items and their values from this host, and forgets linked items. Linked items stay in 1Password. You cannot undo this."
>
  <form class="flex flex-col gap-4" onsubmit={confirm}>
    {#if parts.deletable.length > 0}
      <ul class="max-h-56 list-disc space-y-1 overflow-y-auto pl-5 text-foreground marker:text-muted-foreground">
        {#each parts.deletable as item (item.id)}
          <li class="break-words">{item.name}{item.kind === "linked" ? " (1Password)" : ""}</li>
        {/each}
      </ul>
    {/if}
    {#if parts.kept.length > 0}
      <p class="text-pretty text-(--warning)">
        {parts.kept.length === 1 ? `${parts.kept[0].name} stays: an app uses it.` : `${parts.kept.length} items stay: apps use them.`} Remove those app secrets first.
      </p>
    {/if}
    {#if failedNames.length > 0}
      <p role="alert" class="text-pretty text-xs text-destructive">Could not delete {failedNames.join(", ")}.</p>
    {/if}
    <div class="flex justify-end gap-2">
      <Button type="button" variant="ghost" size="sm" data-dialog-start onclick={() => (isOpen = false)}>Cancel</Button>
      {#if parts.deletable.length > 0}
        <Button type="submit" variant="destructive" size="sm" disabled={isDeleting}>{isDeleting ? "Deleting…" : "Delete"}</Button>
      {/if}
    </div>
  </form>
</VaultDialog>
