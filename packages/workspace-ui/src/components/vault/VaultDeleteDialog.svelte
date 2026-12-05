<script lang="ts">
  /** Confirms the delete of a vault item. The host refuses while an app binds
   *  the item, and its error names the apps. */
  import type { VaultItem } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import VaultDialog from "./VaultDialog.svelte";
  import { usedByText } from "./lib/vault-copy";

  interface Props {
    isOpen: boolean;
    serverId: string;
    item: VaultItem;
  }

  let { isOpen = $bindable(), serverId, item }: Props = $props();

  let error = $state<string | null>(null);
  let isDeleting = $state(false);
  const usedBy = $derived(usedByText(item));

  async function confirm(event: SubmitEvent) {
    event.preventDefault();
    if (isDeleting) return;
    isDeleting = true;
    error = null;
    try {
      await vaultStore.delete(serverId, item.id);
      vaultStore.showDeleted(serverId, item.id);
      isOpen = false;
    } catch (cause) {
      error = errorText(cause);
    } finally {
      isDeleting = false;
    }
  }
</script>

<VaultDialog
  bind:isOpen
  title="Delete {item.name}?"
  description={item.kind === "linked"
    ? "Solus forgets the link. The item stays in 1Password."
    : "Solus deletes the item and its values from this host. You cannot undo this."}
>
  <form class="flex flex-col gap-4" onsubmit={confirm}>
    {#if usedBy}
      <p class="text-pretty text-(--warning)">{usedBy}. Remove those app secrets first.</p>
    {/if}
    {#if error}
      <p role="alert" class="text-pretty text-xs text-destructive">{error}</p>
    {/if}
    <div class="flex justify-end gap-2">
      <Button type="button" variant="ghost" size="sm" data-dialog-start onclick={() => (isOpen = false)}>Cancel</Button>
      <Button type="submit" variant="destructive" size="sm" disabled={isDeleting}>{isDeleting ? "Deleting…" : "Delete"}</Button>
    </div>
  </form>
</VaultDialog>
