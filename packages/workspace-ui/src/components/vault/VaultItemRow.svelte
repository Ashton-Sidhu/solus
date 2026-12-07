<script lang="ts">
  import { Ellipsis, KeyRound, Link2 } from "@lucide/svelte";
  import type { VaultItem } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { threadTime } from "../../lib/relative-time";
  import { highlightRuns } from "../../lib/searchHighlight";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { ListSelectCheckbox, type ListSelection } from "../ui/list-page";
  import { usedByText } from "./lib/vault-copy";
  import { usedByCell } from "./lib/vault-list";

  interface Props {
    serverId: string;
    item: VaultItem;
    query: string;
    selection: ListSelection;
    onOpen: (item: VaultItem) => void;
    onEdit: (item: VaultItem) => void;
    onDelete: (item: VaultItem) => void;
  }

  let { serverId, item, query, selection, onOpen, onEdit, onDelete }: Props = $props();

  let isSavingAllow = $state(false);
  let error = $state<string | null>(null);

  const isSelected = $derived(selection.has(item.id));
  const nameRuns = $derived(highlightRuns(item.name, query));
  const usedBy = $derived(usedByCell(item));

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

<div class="group {isSelected ? 'bg-[color-mix(in_oklch,var(--foreground)_7%,var(--background))]' : ''}" data-testid="vault-item-row" data-selected={isSelected} data-selectable-vault-item={item.id}>
  <div class="flex min-h-10 min-w-0 items-center gap-3 py-1 pr-2 pl-4">
    <ListSelectCheckbox {selection} id={item.id} noun={item.name} />
    <button
      type="button"
      class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 overflow-hidden rounded-md py-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      aria-haspopup="dialog"
      onclick={() => onOpen(item)}
    >
      {#if item.kind === "linked"}
        <Link2 size={16} class="shrink-0 text-muted-foreground" aria-label="Linked from 1Password" />
      {:else}
        <KeyRound size={16} class="shrink-0 text-muted-foreground" aria-label="Saved on this host" />
      {/if}
      <span class="shrink truncate text-sm font-medium text-foreground">
        {#each nameRuns as run, index (index)}{#if run.hit}<b class="font-bold">{run.text}</b>{:else}{run.text}{/if}{/each}
      </span>
      {#if item.alwaysAllowAgents}
        <span class="inline-flex h-[19px] shrink-0 items-center rounded-md bg-[var(--wash-3)] px-[7px] text-xs whitespace-nowrap text-(--solus-text-secondary)">Always allowed</span>
      {/if}
      <span class="min-w-0 flex-1 truncate text-chrome-dense text-muted-foreground @max-[36rem]/pane:hidden">
        {item.fieldNames.join(", ")}
      </span>
    </button>
    <span class="w-32 shrink-0 truncate text-chrome-dense @max-[30rem]/pane:hidden {usedBy ? 'text-(--solus-text-secondary)' : 'text-muted-foreground/70'}" title={usedByText(item) ?? undefined}>
      {usedBy ?? "No apps"}
    </span>
    <span class="w-16 shrink-0 text-right text-chrome-dense text-muted-foreground tabular-nums @max-[30rem]/pane:hidden" title={new Date(item.updatedAt).toLocaleString()}>
      {threadTime(item.updatedAt, Date.now())}
    </span>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground pointer-coarse:tap-area" aria-label="More actions for {item.name}"><Ellipsis size={16} /></Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(14rem,calc(100vw-2rem))]">
        <DropdownMenu.Item onSelect={() => onEdit(item)}>{item.kind === "linked" ? "Rename" : "Edit"}</DropdownMenu.Item>
        <DropdownMenu.CheckboxItem checked={item.alwaysAllowAgents} disabled={isSavingAllow} onCheckedChange={(checked) => void setAlwaysAllow(checked)}>
          Always allow agents
        </DropdownMenu.CheckboxItem>
        <DropdownMenu.Separator />
        <DropdownMenu.Item variant="destructive" onSelect={() => onDelete(item)}>Delete</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
  {#if error}
    <p role="alert" class="pb-2 pl-[4.5rem] text-pretty text-xs text-destructive">{error}</p>
  {/if}
</div>
