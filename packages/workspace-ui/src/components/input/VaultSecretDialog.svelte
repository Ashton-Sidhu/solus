<script lang="ts">
  import { onMount } from "svelte";
  import { Check as CheckIcon, KeyRound as KeyRoundIcon, Link2 as LinkIcon, LockKeyhole as LockIcon, Settings2 as SettingsIcon } from "@lucide/svelte";
  import { ONE_PASSWORD_SECRET_REFERENCE, PASTED_SECRET_NAME, type VaultSecretRequest } from "@solus/contracts/pasted-secrets";
  import type { VaultItem } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import * as Command from "../ui/command";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import { Input } from "../ui/input";
  import { MenuSearch } from "../ui/menu";
  import * as Tabs from "../ui/tabs";
  import VaultDialog from "../vault/VaultDialog.svelte";
  import VaultOnePasswordConnect from "../vault/VaultOnePasswordConnect.svelte";
  import { connectButtonText, OnePasswordConnectFlow } from "../vault/lib/one-password-connect.svelte";
  import { itemFieldOf, itemSecretName, itemSourceText, referenceSecretName, referenceSourceText, shownVaultItems } from "./lib/vault-secret-text";
  import { vaultSecrets } from "./lib/vault-secrets.svelte";

  interface Props {
    serverId: string;
    ownerId: string;
    onAttach: (request: VaultSecretRequest, chip: { name: string; source: string }) => Promise<void>;
    onOpenVaultSettings: () => void;
    onClose: () => void;
  }

  let { serverId, ownerId, onAttach, onOpenVaultSettings, onClose }: Props = $props();

  let isOpen = $state(true);
  let mode = $state<"item" | "reference">("item");
  let query = $state("");
  let chosen = $state<VaultItem | null>(null);
  let field = $state<string | null>(null);
  let reference = $state("");
  let customName = $state<string | null>(null);
  let error = $state<string | null>(null);
  let isAttaching = $state(false);

  const connectFlow = new OnePasswordConnectFlow(() => serverId);
  const host = $derived(vaultStore.hosts.get(serverId));
  const items = $derived(vaultStore.items(serverId));
  const shown = $derived(shownVaultItems(items, query));
  const onePassword = $derived(host?.value?.onePassword ?? null);
  const needsOnePassword = $derived(mode === "reference" && !!onePassword && onePassword.status !== "connected");
  const chosenField = $derived(chosen ? itemFieldOf(chosen, field) : null);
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
    !isAttaching && !!name && !nameProblem && (mode === "item" ? !!chosen : isReferenceValid && onePassword?.status === "connected"),
  );

  onMount(() => void vaultStore.load(serverId, { force: true }));

  function close() {
    isOpen = false;
    onClose();
  }

  function openSettings() {
    close();
    onOpenVaultSettings();
  }

  function choose(item: VaultItem) {
    chosen = item;
    field = null;
    customName = null;
    error = null;
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!canAttach) return;
    const request: VaultSecretRequest = mode === "item" && chosen
      ? { itemId: chosen.id, field: chosenField ?? undefined }
      : { reference: reference.trim() };
    const source = mode === "item" && chosen ? itemSourceText(chosen, chosenField) : referenceSourceText(reference);
    isAttaching = true;
    error = null;
    try {
      await onAttach(request, { name, source });
      close();
    } catch (cause) {
      error = errorText(cause);
    } finally {
      isAttaching = false;
    }
  }
</script>

<VaultDialog
  bind:isOpen
  title="Attach a secret"
  description="The agent gets its name and a private file path, never the value. The file lasts 24 hours."
  {onClose}
>
  <Tabs.Root value={mode} onValueChange={(next) => { mode = next === "reference" ? "reference" : "item"; customName = null; error = null; }}>
    <Tabs.List class="h-8! w-full rounded-lg bg-[var(--wash-2)] p-0.5 pointer-coarse:h-10!" aria-label="Where the secret comes from">
      <Tabs.Trigger value="item" data-dialog-start class="h-full flex-1 cursor-pointer gap-1.5 rounded-md border-0 px-2.5 font-normal text-muted-foreground data-active:bg-(--solus-tx-card-bg)! data-active:text-foreground data-active:shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_11%,transparent),0_1px_3px_color-mix(in_oklch,var(--foreground)_8%,transparent)]!">
        <KeyRoundIcon size={14} aria-hidden="true" />Vault
      </Tabs.Trigger>
      <Tabs.Trigger value="reference" class="h-full flex-1 cursor-pointer gap-1.5 rounded-md border-0 px-2.5 font-normal text-muted-foreground data-active:bg-(--solus-tx-card-bg)! data-active:text-foreground data-active:shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_11%,transparent),0_1px_3px_color-mix(in_oklch,var(--foreground)_8%,transparent)]!">
        <LinkIcon size={14} aria-hidden="true" />1Password
      </Tabs.Trigger>
    </Tabs.List>
  </Tabs.Root>

  {#if needsOnePassword && onePassword && host?.value}
    <div class="flex flex-col gap-3 rounded-xl border border-border px-4 py-3.5">
      <div class="flex min-w-0 items-start gap-3">
        <LinkIcon size={16} class="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <p class="font-medium text-foreground">
            {onePassword.status === "unreachable" ? "Solus cannot reach 1Password" : "Connect 1Password first"}
          </p>
          <p class="text-pretty text-chrome-dense text-muted-foreground">
            {onePassword.status === "unreachable" ? onePassword.reason : "Then paste a secret reference from 1Password here. The host reads the value when you attach it."}
          </p>
        </div>
      </div>
      {#if connectFlow.isOpen}
        <div class="pl-7">
          <VaultOnePasswordConnect flow={connectFlow} app={host.value.onePasswordApp} />
        </div>
      {:else}
        <div class="flex flex-wrap items-center gap-2 pl-7">
          <Button size="sm" disabled={connectFlow.isConnecting} onclick={() => connectFlow.start(onePassword, host.value?.onePasswordApp ?? null)}>
            {connectFlow.isConnecting ? "Approve in 1Password…" : connectButtonText(onePassword, host.value.onePasswordApp)}
          </Button>
          <Button size="sm" variant="ghost" onclick={openSettings}><SettingsIcon size={14} aria-hidden="true" />Vault settings</Button>
        </div>
      {/if}
      {#if connectFlow.error}
        <p role="alert" class="pl-7 text-xs text-pretty text-destructive">{connectFlow.error}</p>
      {/if}
    </div>
    {#if !connectFlow.isOpen}
      <div class="flex justify-end">
        <Button type="button" variant="ghost" size="sm" onclick={close}>Cancel</Button>
      </div>
    {/if}
  {:else}
    <form class="flex flex-col gap-4" onsubmit={submit}>
      {#if mode === "item"}
        <div class="flex flex-col gap-1.5">
          <span class="font-medium text-foreground">Item</span>
          <div class="overflow-hidden rounded-xl border border-border">
            <Command.Root shouldFilter={false} label="Vault items">
              <MenuSearch bind:value={query} placeholder="Search the vault" />
              <Command.List class="max-h-[min(15rem,calc(100dvh-26rem))] overflow-y-auto p-1">
                {#if host?.status === "refused"}
                  <p class="px-2.5 py-3 text-center text-xs text-pretty text-muted-foreground">Only the owner of this machine can use its vault.</p>
                {:else if host?.status === "error" && items.length === 0}
                  <div class="flex flex-col items-start gap-2 px-2.5 py-2">
                    <p role="alert" class="text-pretty text-xs text-destructive">{host.error}</p>
                    <Button variant="outline" size="sm" onclick={() => void vaultStore.load(serverId, { force: true })}>Try again</Button>
                  </div>
                {:else if !host?.value}
                  <ContentSkeleton label="Loading the vault" />
                {:else if items.length === 0}
                  <div class="flex flex-col items-center gap-2 px-4 py-5 text-center">
                    <p class="font-medium text-foreground">The vault is empty</p>
                    <p class="text-pretty text-chrome-dense text-muted-foreground">Add an item in Settings, or attach a 1Password reference.</p>
                    <div class="flex flex-wrap justify-center gap-2 pt-1">
                      <Button size="sm" variant="outline" onclick={openSettings}>Add an item</Button>
                      <Button size="sm" variant="ghost" onclick={() => (mode = "reference")}>Use 1Password</Button>
                    </div>
                  </div>
                {:else}
                  {#each shown as item (item.id)}
                    <Command.Item value={item.id} onSelect={() => choose(item)} class="gap-2.5 py-1.5 {chosen?.id === item.id ? 'bg-accent' : ''}">
                      <span class="flex size-7 shrink-0 items-center justify-center rounded-md bg-[var(--wash-2)] text-muted-foreground">
                        {#if item.kind === "linked"}<LinkIcon size={14} aria-hidden="true" />{:else}<KeyRoundIcon size={14} aria-hidden="true" />{/if}
                      </span>
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span class="truncate text-foreground">{item.name}</span>
                        <span class="truncate text-xs text-muted-foreground">{item.kind === "linked" ? "1Password" : "Saved"} · {item.fieldNames.join(", ")}</span>
                      </span>
                      {#if chosen?.id === item.id}
                        <CheckIcon size={16} class="shrink-0 text-(--solus-accent)" aria-label="Chosen" />
                      {/if}
                    </Command.Item>
                  {:else}
                    <p class="px-2.5 py-3 text-center text-xs text-muted-foreground">No items match “{query}”</p>
                  {/each}
                {/if}
              </Command.List>
            </Command.Root>
          </div>
        </div>
        {#if chosen && chosen.fieldNames.length > 1}
          <div class="flex flex-col gap-1.5" role="radiogroup" aria-label="Field of {chosen.name}">
            <span class="font-medium text-foreground">Field</span>
            <div class="flex flex-wrap gap-1.5">
              {#each chosen.fieldNames as fieldName (fieldName)}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  role="radio"
                  aria-checked={chosenField === fieldName}
                  class="font-mono {chosenField === fieldName ? 'border-(--solus-accent) bg-[color-mix(in_oklch,var(--solus-accent)_8%,transparent)] text-foreground' : 'text-muted-foreground'}"
                  onclick={() => { field = fieldName; customName = null; }}
                >{fieldName}</Button>
              {/each}
            </div>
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
          <span class="text-xs text-pretty {reference.trim() && !isReferenceValid ? 'text-destructive' : 'text-muted-foreground'}">
            {reference.trim() && !isReferenceValid
              ? "Use the form op://vault/item/field."
              : "In 1Password, open a field’s menu and choose Copy Secret Reference."}
          </span>
        </label>
      {/if}

      <label class="flex flex-col gap-1.5">
        <span class="font-medium text-foreground">Name</span>
        <Input
          value={name}
          placeholder="SECRET_NAME"
          autocomplete="off"
          spellcheck={false}
          class="font-mono"
          aria-invalid={!!nameProblem}
          oninput={(event) => (customName = event.currentTarget.value)}
        />
        <span class="text-xs text-pretty {nameProblem ? 'text-destructive' : 'text-muted-foreground'}" role={nameProblem ? "alert" : undefined}>
          {nameProblem ?? "The agent sees this name in your message."}
        </span>
      </label>

      {#if error}
        <p role="alert" class="rounded-lg bg-[color-mix(in_oklch,var(--destructive)_8%,transparent)] px-3 py-2 text-xs text-pretty text-destructive">{error}</p>
      {/if}
      <div class="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onclick={close}>Cancel</Button>
        <Button type="submit" size="sm" disabled={!canAttach} aria-busy={isAttaching}>
          <LockIcon size={14} aria-hidden="true" />{isAttaching ? "Adding…" : "Add to message"}
        </Button>
      </div>
    </form>
  {/if}
</VaultDialog>
