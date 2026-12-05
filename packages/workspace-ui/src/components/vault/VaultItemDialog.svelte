<script lang="ts">
  /** Add or edit a vault item. On an edit the values are empty, because the
   *  client never has them: empty values keep the saved ones, and entered
   *  values replace every field (lib/vault-item-form.ts). */
  import { Plus, X } from "@lucide/svelte";
  import type { VaultItem } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import VaultDialog from "./VaultDialog.svelte";
  import { canAddField, fieldDraft, itemDraft, itemSaveRequest } from "./lib/vault-item-form";

  interface Props {
    isOpen: boolean;
    serverId: string;
    /** The item to edit; null adds an item. */
    item: VaultItem | null;
  }

  let { isOpen = $bindable(), serverId, item }: Props = $props();

  // The parent mounts the dialog for each open, so the draft starts from the item once.
  // svelte-ignore state_referenced_locally
  const draft = $state(itemDraft(item));
  let error = $state<string | null>(null);
  let isSaving = $state(false);

  const isLinked = $derived(item?.kind === "linked");

  function addField() {
    if (!canAddField(draft)) return;
    draft.fields.push(fieldDraft());
    error = null;
  }

  function removeField(index: number) {
    draft.fields.splice(index, 1);
    error = null;
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (isSaving) return;
    const result = itemSaveRequest(draft, item);
    if ("error" in result) {
      error = result.error;
      return;
    }
    isSaving = true;
    error = null;
    try {
      vaultStore.showSaved(serverId, await vaultStore.save(serverId, result.request));
      isOpen = false;
    } catch (cause) {
      error = errorText(cause);
    } finally {
      isSaving = false;
    }
  }
</script>

<VaultDialog
  bind:isOpen
  title={item ? `Edit ${item.name}` : "Add an item"}
  description={isLinked
    ? "The values of this item stay in 1Password. Only its name changes here."
    : item
      ? "Leave the values empty to keep them. Enter values to replace all fields."
      : "Agents and apps use the values without seeing them."}
>
  <form class="flex flex-col gap-4" onsubmit={submit}>
    <label class="flex flex-col gap-1.5">
      <span class="font-medium text-foreground">Name</span>
      <Input bind:value={draft.name} placeholder="GitHub" autocomplete="off" spellcheck={false} maxlength={100} />
    </label>

    {#if !isLinked}
      <fieldset class="flex flex-col gap-2">
        <legend class="mb-1.5 font-medium text-foreground">Fields</legend>
        {#each draft.fields as field, index (field.key)}
          <div class="flex min-w-0 items-center gap-2">
            <Input
              bind:value={field.name}
              class="w-[38%] min-w-0 shrink-0"
              placeholder="Field name"
              aria-label="Name of field {index + 1}"
              autocomplete="off"
              spellcheck={false}
              maxlength={64}
            />
            <Input
              bind:value={field.value}
              type="password"
              class="min-w-0 flex-1"
              placeholder={item ? "Keep the current value" : "Value"}
              aria-label="Value of field {index + 1}"
              autocomplete="new-password"
              spellcheck={false}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              class="shrink-0 text-muted-foreground pointer-coarse:tap-area"
              aria-label="Remove field {field.name || index + 1}"
              disabled={draft.fields.length === 1}
              onclick={() => removeField(index)}
            >
              <X size={14} />
            </Button>
          </div>
        {/each}
        <Button type="button" variant="ghost" size="sm" class="self-start text-muted-foreground" disabled={!canAddField(draft)} onclick={addField}>
          <Plus size={14} />Add field
        </Button>
      </fieldset>
    {/if}

    {#if error}
      <p role="alert" class="text-pretty text-xs text-destructive">{error}</p>
    {/if}

    <div class="flex justify-end gap-2">
      <Button type="button" variant="ghost" size="sm" onclick={() => (isOpen = false)}>Cancel</Button>
      <Button type="submit" size="sm" disabled={isSaving}>{isSaving ? "Saving…" : item ? "Save" : "Add item"}</Button>
    </div>
  </form>
</VaultDialog>
