<script lang="ts">
  import { onMount } from "svelte";
  import { Check as CheckIcon } from "@lucide/svelte";
  import { ONE_PASSWORD_SECRET_REFERENCE, PASTED_SECRET_NAME, type VaultSecretRequest } from "@solus/contracts/pasted-secrets";
  import type { VaultItem } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import * as Command from "../ui/command";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import { Input } from "../ui/input";
  import { MenuSearch } from "../ui/menu";
  import * as Select from "../ui/select";
  import * as Tabs from "../ui/tabs";
  import VaultDialog from "../vault/VaultDialog.svelte";
  import { itemFieldOf, itemSecretName, referenceSecretName, referenceSourceText, shownVaultItems } from "./lib/vault-secret-text";
  import { vaultSecrets } from "./lib/vault-secrets.svelte";

  interface Props {
    serverId: string;
    ownerId: string;
    onAttach: (request: VaultSecretRequest, chip: { name: string; source: string }) => Promise<void>;
    onClose: () => void;
  }

  let { serverId, ownerId, onAttach, onClose }: Props = $props();

  let isOpen = $state(true);
  let mode = $state<"item" | "reference">("item");
  let query = $state("");
  let chosen = $state<VaultItem | null>(null);
  let field = $state<string | null>(null);
  let reference = $state("");
  let customName = $state<string | null>(null);
  let error = $state<string | null>(null);
  let isAttaching = $state(false);

  const host = $derived(vaultStore.hosts.get(serverId));
  const items = $derived(vaultStore.items(serverId));
  const shown = $derived(shownVaultItems(items, query));
  const onePassword = $derived(host?.value?.onePassword ?? null);
  const isReferenceValid = $derived(ONE_PASSWORD_SECRET_REFERENCE.test(reference.trim()));
  const suggestedName = $derived(
    mode === "item" ? (chosen ? itemSecretName(chosen, field) : "") : (referenceSecretName(reference) ?? ""),
  );
  const name = $derived(customName ?? suggestedName);
  const nameProblem = $derived(
    !name ? null
      : !PASTED_SECRET_NAME.test(name) ? "Use letters, digits, and underscores. Do not start with a digit."
      : vaultSecrets.isNameTaken(ownerId, name) ? "Another secret on this message has this name."
      : null,
  );
  const canAttach = $derived(
    !isAttaching && !!name && !nameProblem && (mode === "item" ? !!chosen : isReferenceValid && onePassword?.status !== "not-connected"),
  );

  onMount(() => void vaultStore.load(serverId, { force: true }));

  function choose(item: VaultItem) {
    chosen = item;
    field = null;
    error = null;
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!canAttach) return;
    const request: VaultSecretRequest = mode === "item" && chosen
      ? { itemId: chosen.id, field: itemFieldOf(chosen, field) ?? undefined }
      : { reference: reference.trim() };
    const source = mode === "item" && chosen ? chosen.name : referenceSourceText(reference);
    isAttaching = true;
    error = null;
    try {
      await onAttach(request, { name, source });
      isOpen = false;
      onClose();
    } catch (cause) {
      error = errorText(cause);
    } finally {
      isAttaching = false;
    }
  }
</script>

<VaultDialog
  bind:isOpen
  wide
  title="Attach a secret"
  description="The host reads the value and saves it in a private file. The message gets only the name and the file path. The agent's commands can read the file for 24 hours."
  {onClose}
>
  <form class="flex flex-col gap-4" onsubmit={submit}>
    <Tabs.Root value={mode} onValueChange={(next) => { mode = next === "reference" ? "reference" : "item"; error = null; }}>
      <Tabs.List class="h-8! w-full rounded-lg bg-[var(--wash-2)] p-0.5 pointer-coarse:h-10!" aria-label="Where the secret comes from">
        <Tabs.Trigger value="item" data-dialog-start class="h-full flex-1 cursor-pointer rounded-md border-0 px-2.5 font-normal text-muted-foreground data-active:bg-(--solus-tx-card-bg)! data-active:text-foreground data-active:shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_11%,transparent),0_1px_3px_color-mix(in_oklch,var(--foreground)_8%,transparent)]!">Vault item</Tabs.Trigger>
        <Tabs.Trigger value="reference" class="h-full flex-1 cursor-pointer rounded-md border-0 px-2.5 font-normal text-muted-foreground data-active:bg-(--solus-tx-card-bg)! data-active:text-foreground data-active:shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_11%,transparent),0_1px_3px_color-mix(in_oklch,var(--foreground)_8%,transparent)]!">1Password reference</Tabs.Trigger>
      </Tabs.List>
    </Tabs.Root>

    {#if mode === "item"}
      <div class="overflow-hidden rounded-xl border border-border">
        <Command.Root shouldFilter={false} label="Vault items">
          <MenuSearch bind:value={query} placeholder="Search the vault" />
          <Command.List class="max-h-[min(16rem,calc(100dvh-24rem))] overflow-y-auto p-1.5">
            {#if host?.status === "refused"}
              <p class="px-2.5 py-3 text-center text-xs text-pretty text-muted-foreground">Only the owner of this machine can use its vault.</p>
            {:else if host?.status === "error" && items.length === 0}
              <div class="flex flex-col items-start gap-2 px-2.5 py-2">
                <p role="alert" class="text-pretty text-xs text-destructive">{host.error}</p>
                <Button variant="outline" size="sm" onclick={() => void vaultStore.load(serverId, { force: true })}>Try again</Button>
              </div>
            {:else if !host?.value}
              <ContentSkeleton label="Loading the vault" />
            {:else}
              {#each shown as item (item.id)}
                <Command.Item value={item.id} onSelect={() => choose(item)}>
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="truncate text-foreground">{item.name}</span>
                    <span class="truncate text-xs text-muted-foreground">{item.kind === "linked" ? "1Password" : "Saved"} · {item.fieldNames.join(", ")}</span>
                  </span>
                  {#if chosen?.id === item.id}
                    <CheckIcon size={16} class="shrink-0 text-(--solus-accent)" aria-label="Chosen" />
                  {/if}
                </Command.Item>
              {:else}
                <p class="px-2.5 py-3 text-center text-xs text-pretty text-muted-foreground">
                  {query ? "No items match" : "The vault has no items. Add one in Settings → Vault, or use a 1Password reference."}
                </p>
              {/each}
            {/if}
          </Command.List>
        </Command.Root>
      </div>
      {#if chosen && chosen.fieldNames.length > 1}
        <div class="flex items-center gap-3">
          <span class="shrink-0 text-(--solus-text-secondary)">Field</span>
          <Select.Root type="single" value={itemFieldOf(chosen, field) ?? ""} onValueChange={(next) => (field = next)}>
            <Select.Trigger size="sm" aria-label="Field of {chosen.name}" class="h-8 max-w-full min-w-0 overflow-hidden">
              <span class="truncate">{itemFieldOf(chosen, field)}</span>
            </Select.Trigger>
            <Select.Content align="start" class="max-h-64">
              {#each chosen.fieldNames as fieldName (fieldName)}
                <Select.Item value={fieldName} label={fieldName} />
              {/each}
            </Select.Content>
          </Select.Root>
        </div>
      {/if}
    {:else}
      <label class="flex flex-col gap-1.5">
        <span class="font-medium text-foreground">Secret reference</span>
        <Input
          bind:value={reference}
          placeholder="op://Private/Stripe/credential"
          autocomplete="off"
          spellcheck={false}
          class="font-mono"
          aria-invalid={!!reference.trim() && !isReferenceValid}
        />
        <span class="text-xs text-pretty text-muted-foreground">
          {#if onePassword?.status === "not-connected"}
            Connect 1Password in Settings → Vault first.
          {:else if reference.trim() && !isReferenceValid}
            Use the form op://vault/item/field. In 1Password, use Copy Secret Reference on a field.
          {:else}
            The host reads the value from 1Password now. It does not save the reference in the vault.
          {/if}
        </span>
      </label>
    {/if}

    <label class="flex flex-col gap-1.5">
      <span class="font-medium text-foreground">Name in the message</span>
      <Input
        value={name}
        placeholder="STRIPE_SECRET_KEY"
        autocomplete="off"
        spellcheck={false}
        class="font-mono"
        aria-invalid={!!nameProblem}
        oninput={(event) => (customName = event.currentTarget.value)}
      />
    </label>
    {#if nameProblem}
      <p role="alert" class="text-xs text-pretty text-destructive">{nameProblem}</p>
    {/if}
    {#if error}
      <p role="alert" class="text-xs text-pretty text-destructive">{error}</p>
    {/if}
    <div class="flex justify-end gap-2">
      <Button type="button" variant="ghost" size="sm" onclick={() => { isOpen = false; onClose(); }}>Cancel</Button>
      <Button type="submit" size="sm" disabled={!canAttach} aria-busy={isAttaching}>{isAttaching ? "Attaching…" : "Attach"}</Button>
    </div>
  </form>
</VaultDialog>
