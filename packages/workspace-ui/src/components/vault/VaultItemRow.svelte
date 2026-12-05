<script lang="ts">
  /** One vault item: its name, kind, field names, source, and the apps that use
   *  it, with "Always allow agents" at the trailing edge. Opening the row shows
   *  its fields, each with a reveal and a copy control. */
  import { ChevronRight, Ellipsis } from "@lucide/svelte";
  import type { VaultItem } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Switch } from "../ui/switch";
  import VaultFieldValue from "./VaultFieldValue.svelte";
  import { itemKindLabel, itemSourceText, usedByText } from "./lib/vault-copy";

  interface Props {
    serverId: string;
    item: VaultItem;
    onEdit: (item: VaultItem) => void;
    onDelete: (item: VaultItem) => void;
  }

  let { serverId, item, onEdit, onDelete }: Props = $props();

  let isOpen = $state(false);
  let isSavingAllow = $state(false);
  let error = $state<string | null>(null);

  const usedBy = $derived(usedByText(item));
  const fieldsId = $derived(`vault-item-fields-${item.id}`);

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

<div class="px-4 py-3" data-testid="vault-item-row">
  <div class="flex min-w-0 items-center gap-3">
    <button
      type="button"
      class="flex min-w-0 flex-1 cursor-pointer items-start gap-2 overflow-hidden rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      aria-expanded={isOpen}
      aria-controls={fieldsId}
      onclick={() => (isOpen = !isOpen)}
    >
      <ChevronRight size={14} class="mt-[3px] shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none {isOpen ? 'rotate-90' : ''}" aria-hidden="true" />
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="flex min-w-0 items-center gap-2">
          <span class="truncate text-sm font-medium text-foreground">{item.name}</span>
          <span class="shrink-0 rounded-full border border-border px-1.5 py-px text-[11px] leading-[1.5] text-muted-foreground">{itemKindLabel(item)}</span>
        </span>
        <span class="truncate text-chrome-dense text-muted-foreground">
          {item.fieldNames.length > 0 ? item.fieldNames.join(" · ") : "No fields"} — {itemSourceText(item.source)}
        </span>
        {#if usedBy}
          <span class="truncate text-chrome-dense text-muted-foreground">{usedBy}</span>
        {/if}
      </span>
    </button>
    <label class="flex shrink-0 cursor-pointer items-center gap-2 text-chrome-dense text-muted-foreground">
      <span class="@max-[30rem]/pane:sr-only">Always allow agents</span>
      <Switch
        size="sm"
        bind:checked={() => item.alwaysAllowAgents, (checked) => void setAlwaysAllow(checked)}
        disabled={isSavingAllow}
        aria-label="Always allow agents to use {item.name}"
      />
    </label>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground pointer-coarse:tap-area" aria-label="More actions for {item.name}"><Ellipsis size={16} /></Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(12rem,calc(100vw-2rem))]">
        <DropdownMenu.Item onSelect={() => onEdit(item)}>{item.kind === "linked" ? "Rename" : "Edit"}</DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item variant="destructive" onSelect={() => onDelete(item)}>Delete</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
  {#if error}
    <p role="alert" class="mt-1.5 pl-[22px] text-pretty text-xs text-destructive">{error}</p>
  {/if}
  {#if isOpen}
    <div id={fieldsId} class="mt-2 flex flex-col pl-[22px]">
      {#each item.fieldNames as field (field)}
        <VaultFieldValue {serverId} itemId={item.id} {field} />
      {:else}
        <p class="py-1.5 text-chrome-dense text-muted-foreground">This item has no fields.</p>
      {/each}
      {#if item.reference}
        <p class="py-1.5 text-chrome-dense text-muted-foreground">Read from 1Password at each use.</p>
      {/if}
    </div>
  {/if}
</div>
