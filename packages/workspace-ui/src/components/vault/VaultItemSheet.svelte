<script lang="ts">
  import { Dialog } from "bits-ui";
  import { X } from "@lucide/svelte";
  import type { VaultItem, VaultProtection } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import { RowCard } from "../ui/row-card";
  import { Switch } from "../ui/switch";
  import VaultFieldValue from "./VaultFieldValue.svelte";
  import { deleteBlockedText, itemSheetDetail, itemSourceText, itemUseText } from "./lib/vault-copy";

  interface Props {
    isOpen: boolean;
    serverId: string;
    item: VaultItem;
    protection: VaultProtection;
    onEdit: (item: VaultItem) => void;
    onDelete: (item: VaultItem) => void;
  }

  let { isOpen = $bindable(), serverId, item, protection, onEdit, onDelete }: Props = $props();

  let isSavingAllow = $state(false);
  let error = $state<string | null>(null);
  const deleteBlocked = $derived(deleteBlockedText(item));

  async function setAlwaysAllow(alwaysAllowAgents: boolean) {
    if (isSavingAllow) return;
    isSavingAllow = true;
    error = null;
    try {
      vaultStore.showSaved(serverId, await vaultStore.save(serverId, { id: item.id, name: item.name, alwaysAllowAgents }));
    } catch (cause) {
      error = errorText(cause);
    } finally {
      isSavingAllow = false;
    }
  }
</script>

<Dialog.Root bind:open={isOpen}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] bg-black/10 duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none dark:bg-black/30" />
    <Dialog.Content
      class="fixed inset-y-2 right-2 z-[10001] flex w-[min(26rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-2xl bg-(--solus-popover-bg) text-workspace-chrome shadow-(--solus-popover-shadow) duration-200 data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-right-2 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none"
      data-testid="vault-item-sheet"
    >
      <div class="flex h-12 shrink-0 items-center gap-2 border-b border-border/70 pr-2 pl-5">
        <span class="min-w-0 flex-1 truncate text-muted-foreground">{item.kind === "linked" ? "Linked item" : "Saved item"}</span>
        <Button variant="outline" size="sm" onclick={() => onEdit(item)}>{item.kind === "linked" ? "Rename" : "Edit"}</Button>
        <Dialog.Close>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="icon-sm" class="text-muted-foreground pointer-coarse:tap-area" aria-label="Close"><X size={16} /></Button>
          {/snippet}
        </Dialog.Close>
      </div>

      <div class="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-5">
        <div class="flex flex-col gap-1">
          <Dialog.Title class="text-lg font-semibold tracking-[-0.01em] break-words text-foreground">{item.name}</Dialog.Title>
          <Dialog.Description class="text-pretty text-muted-foreground">{itemSheetDetail(item, protection)}</Dialog.Description>
        </div>

        <section class="flex flex-col gap-2" aria-label="Fields">
          <h3 class="text-xs font-medium text-muted-foreground">Fields</h3>
          {#if item.fieldNames.length > 0}
            <RowCard>
              {#each item.fieldNames as field (field)}
                <div class="px-3"><VaultFieldValue {serverId} itemId={item.id} {field} /></div>
              {/each}
            </RowCard>
          {:else}
            <p class="text-muted-foreground">This item has no fields.</p>
          {/if}
        </section>

        <div class="flex flex-col gap-1.5">
          <label class="flex cursor-pointer items-start justify-between gap-4">
            <span class="flex min-w-0 flex-col gap-0.5">
              <span class="font-medium text-foreground">Always allow agents</span>
              <span class="text-pretty text-chrome-dense text-muted-foreground">
                {item.alwaysAllowAgents ? `An agent that asks for “${item.name}” gets it with no card.` : "You choose this item on a card each time."}
              </span>
            </span>
            <Switch
              bind:checked={() => item.alwaysAllowAgents, (checked) => void setAlwaysAllow(checked)}
              disabled={isSavingAllow}
              aria-label="Always allow agents to use {item.name}"
            />
          </label>
          {#if error}
            <p role="alert" class="text-pretty text-xs text-destructive">{error}</p>
          {/if}
        </div>

        {#if item.usedBy.length > 0}
          <section class="flex flex-col gap-2" aria-label="Used by">
            <h3 class="text-xs font-medium text-muted-foreground">Used by</h3>
            <RowCard>
              {#each item.usedBy as use (`${use.appId}:${use.secret}`)}
                <div class="flex min-w-0 items-baseline gap-3 px-3 py-2.5">
                  <span class="shrink-0 font-medium text-foreground">{use.appName}</span>
                  <span class="min-w-0 truncate text-chrome-dense text-muted-foreground" title={itemUseText(use)}>{itemUseText(use)}</span>
                </div>
              {/each}
            </RowCard>
          </section>
        {/if}

        <p class="text-chrome-dense text-muted-foreground">{itemSourceText(item.source)}.</p>
      </div>

      <div class="flex shrink-0 items-center gap-3 border-t border-border/70 px-5 py-3">
        <p class="min-w-0 flex-1 text-pretty text-chrome-dense text-muted-foreground">{deleteBlocked ?? ""}</p>
        <Button variant="ghost" size="sm" class="text-destructive hover:text-destructive" disabled={deleteBlocked !== null} onclick={() => onDelete(item)}>
          Delete
        </Button>
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
