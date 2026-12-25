<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Dialog } from "bits-ui";
  import {
    ArrowLeft as ArrowLeftIcon,
    ArrowRight as ArrowRightIcon,
    CornerDownLeft as ReturnIcon,
    KeyRound as KeyRoundIcon,
    Link2 as LinkIcon,
    Search as SearchIcon,
  } from "@lucide/svelte";
  import { ONE_PASSWORD_SECRET_REFERENCE, PASTED_SECRET_NAME, type VaultSecretRequest } from "@solus/contracts/pasted-secrets";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import VaultOnePasswordConnect from "../vault/VaultOnePasswordConnect.svelte";
  import { connectButtonText, OnePasswordConnectFlow } from "../vault/lib/one-password-connect.svelte";
  import { itemSecretName, itemSourceText, referenceSecretName, referenceSourceText, vaultFieldRows } from "./lib/vault-secret-text";
  import { vaultSecrets } from "./lib/vault-secrets.svelte";

  interface Props {
    serverId: string;
    ownerId: string;
    onAttach: (request: VaultSecretRequest, chip: { name: string; source: string }) => Promise<void>;
    onOpenVaultSettings: () => void;
    onClose: () => void;
  }

  let { serverId, ownerId, onAttach, onOpenVaultSettings, onClose }: Props = $props();

  const id = $props.id();
  let isOpen = $state(true);
  let mode = $state<"item" | "reference">("item");
  let query = $state("");
  let reference = $state("");
  let activeKey = $state<string | null>(null);
  let nameEdit = $state<{ key: string; value: string } | null>(null);
  let error = $state<string | null>(null);
  let isAttaching = $state(false);
  let searchEl = $state<HTMLInputElement | null>(null);
  let referenceEl = $state<HTMLInputElement | null>(null);

  const connectFlow = new OnePasswordConnectFlow(() => serverId);
  const host = $derived(vaultStore.hosts.get(serverId));
  const items = $derived(vaultStore.items(serverId));
  const rows = $derived(vaultFieldRows(items, query));
  const activeRow = $derived(rows.find((row) => row.key === activeKey) ?? rows[0] ?? null);
  const onePassword = $derived(host?.value?.onePassword ?? null);
  const isReferenceValid = $derived(ONE_PASSWORD_SECRET_REFERENCE.test(reference.trim()));
  const choiceKey = $derived(mode === "item" ? (activeRow?.key ?? "") : `op:${reference.trim()}`);
  const suggestedName = $derived(
    mode === "item" ? (activeRow ? itemSecretName(activeRow.item, activeRow.field) : "") : (referenceSecretName(reference) ?? ""),
  );
  const name = $derived(nameEdit?.key === choiceKey ? nameEdit.value : suggestedName);
  const nameProblem = $derived(
    !name ? null
      : !PASTED_SECRET_NAME.test(name) ? "Use letters, digits, and underscores. Do not start with a digit."
      : vaultSecrets.isNameTaken(ownerId, name) ? "Another secret on this message has this name."
      : null,
  );
  const canAttach = $derived(
    !isAttaching && !!name && !nameProblem && (mode === "item" ? !!activeRow : isReferenceValid && onePassword?.status === "connected"),
  );

  onMount(() => void vaultStore.load(serverId, { force: true }));

  function rowId(key: string): string {
    return `${id}-${key.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  }

  function close() {
    isOpen = false;
  }

  function openSettings() {
    close();
    onOpenVaultSettings();
  }

  function showReference() {
    mode = "reference";
    error = null;
    void tick().then(() => referenceEl?.focus());
  }

  function showVault() {
    mode = "item";
    error = null;
    void tick().then(() => searchEl?.focus());
  }

  function move(step: number) {
    if (rows.length === 0) return;
    const index = activeRow ? rows.indexOf(activeRow) : -1;
    const next = rows[(index + step + rows.length) % rows.length];
    activeKey = next.key;
    void tick().then(() => document.getElementById(rowId(next.key))?.scrollIntoView({ block: "nearest" }));
  }

  function keydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (mode === "item" && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      // Return attaches here and never reaches the composer, which would send the draft.
      event.preventDefault();
      event.stopPropagation();
      void attach();
    }
  }

  async function attach() {
    if (!canAttach) return;
    const request: VaultSecretRequest = mode === "item" && activeRow
      ? { itemId: activeRow.item.id, field: activeRow.field }
      : { reference: reference.trim() };
    const source = mode === "item" && activeRow ? itemSourceText(activeRow.item, activeRow.field) : referenceSourceText(reference);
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

<Dialog.Root bind:open={isOpen}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none" />
    <Dialog.Content
      onOpenAutoFocus={(event) => { event.preventDefault(); searchEl?.focus(); }}
      onCloseAutoFocus={(event) => {
        // The owner unmounts this and puts focus back in the composer once the focus trap has let go.
        event.preventDefault();
        onClose();
      }}
      onEscapeKeydown={(event) => { if (mode === "reference" && !connectFlow.isOpen) { event.preventDefault(); showVault(); } }}
      class="text-workspace-chrome fixed inset-x-0 top-[max(1rem,16vh)] z-[10001] mx-auto flex max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-[14px] border border-(--solus-container-border) bg-(--solus-container-bg) shadow-(--solus-popover-shadow) duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none"
    >
      <Dialog.Title class="sr-only">Attach a secret</Dialog.Title>
      <Dialog.Description class="sr-only">The agent gets the name and a private file path, never the value.</Dialog.Description>

      <div class="flex shrink-0 items-center gap-2.5 border-b border-(--solus-container-border) px-4.5 py-3.5">
        {#if mode === "item"}
          <SearchIcon size={20} strokeWidth={1.7} class="shrink-0 text-(--solus-text-secondary)" aria-hidden="true" />
          <input
            bind:this={searchEl}
            bind:value={query}
            onkeydown={keydown}
            role="combobox"
            aria-expanded="true"
            aria-controls="{id}-fields"
            aria-activedescendant={activeRow ? rowId(activeRow.key) : undefined}
            aria-label="Search vault items and fields"
            placeholder="Search vault items and fields"
            autocomplete="off"
            spellcheck={false}
            class="min-w-0 flex-1 bg-transparent text-[1.0625rem]/5 font-medium text-(--solus-text-primary) outline-none placeholder:font-normal placeholder:text-(--solus-placeholder)"
          />
        {:else}
          <Button variant="ghost" size="icon-sm" class="-ml-1.5 shrink-0 text-(--solus-text-secondary)" aria-label="Back to the vault" onclick={showVault}>
            <ArrowLeftIcon size={18} />
          </Button>
          <input
            bind:this={referenceEl}
            bind:value={reference}
            onkeydown={keydown}
            aria-label="1Password secret reference"
            aria-invalid={!!reference.trim() && !isReferenceValid}
            placeholder="op://vault/item/field"
            autocomplete="off"
            spellcheck={false}
            class="min-w-0 flex-1 bg-transparent font-mono text-[0.9375rem]/5 text-(--solus-text-primary) outline-none placeholder:text-(--solus-placeholder)"
          />
        {/if}
        <span class="shrink-0 font-mono text-insights-table/5 text-(--solus-text-secondary) pointer-coarse:hidden" aria-hidden="true">esc</span>
      </div>

      {#if mode === "item"}
        <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {#if host?.status === "refused"}
            <p class="px-4.5 py-5 text-center text-pretty text-(--solus-text-tertiary)">Only the owner of this machine can use its vault.</p>
          {:else if host?.status === "error" && items.length === 0}
            <div class="flex flex-col items-start gap-2 px-4.5 py-4">
              <p role="alert" class="text-pretty text-chrome-dense text-destructive">{host.error}</p>
              <Button variant="outline" size="sm" onclick={() => void vaultStore.load(serverId, { force: true })}>Try again</Button>
            </div>
          {:else if !host?.value}
            <div class="px-4.5 py-3"><ContentSkeleton label="Loading the vault" /></div>
          {:else if items.length === 0}
            <div class="flex flex-col items-start gap-2 px-4.5 py-4">
              <p class="text-pretty text-(--solus-text-secondary)">The vault has no items yet.</p>
              <Button variant="outline" size="sm" onclick={openSettings}>Add an item in Settings</Button>
            </div>
          {:else}
            <p class="shrink-0 px-4.5 pt-3 pb-1.25 text-chrome-dense/5 font-semibold text-(--solus-text-secondary)" id="{id}-label">
              {query.trim() ? "Matching fields" : "Fields"}
            </p>
            <div id="{id}-fields" role="listbox" aria-labelledby="{id}-label" class="flex flex-col pb-1.5">
              {#each rows as row (row.key)}
                {@const isActive = row.key === activeRow?.key}
                <button
                  type="button"
                  tabindex="-1"
                  role="option"
                  id={rowId(row.key)}
                  aria-selected={isActive}
                  onmousedown={(event) => event.preventDefault()}
                  onclick={() => (activeKey = row.key)}
                  ondblclick={() => void attach()}
                  class="mx-2 my-0.5 flex min-w-0 cursor-pointer items-center gap-2.5 overflow-hidden rounded-[7px] px-2.75 py-2 text-left {isActive ? 'bg-(--solus-accent-soft)' : 'hover:bg-(--solus-surface-hover)'}"
                >
                  {#if row.item.kind === "linked"}
                    <LinkIcon size={16} strokeWidth={1.7} class="shrink-0 text-(--solus-text-secondary)" aria-hidden="true" />
                  {:else}
                    <KeyRoundIcon size={16} strokeWidth={1.7} class="shrink-0 text-(--solus-text-secondary)" aria-hidden="true" />
                  {/if}
                  <span class="min-w-0 shrink truncate font-[550] text-(--solus-text-primary)">{row.item.name}</span>
                  <span class="shrink-0 text-(--solus-text-secondary)" aria-hidden="true">/</span>
                  <span class="min-w-0 flex-1 truncate font-mono text-insights-table/5 text-(--solus-text-primary)">{row.field}</span>
                  <ReturnIcon size={14} class="shrink-0 text-(--solus-text-primary) {isActive ? '' : 'invisible'}" aria-hidden="true" />
                </button>
              {:else}
                <p class="px-4.5 py-2 text-(--solus-text-tertiary)">No fields match “{query}”.</p>
              {/each}
            </div>
          {/if}
        </div>
        <button
          type="button"
          onclick={showReference}
          class="flex shrink-0 cursor-pointer items-center gap-2.5 border-t border-(--solus-container-border) px-4.5 py-2.5 text-left text-(--solus-text-primary) hover:bg-(--solus-surface-hover) focus-visible:bg-(--solus-surface-hover) focus-visible:outline-none"
        >
          <LinkIcon size={16} strokeWidth={1.7} class="shrink-0" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">Use a 1Password reference</span>
          <ArrowRightIcon size={16} class="shrink-0" aria-hidden="true" />
        </button>
      {:else}
        <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4.5 py-3.5">
          {#if onePassword && onePassword.status !== "connected" && host?.value}
            <div class="flex flex-col gap-1">
              <p class="font-medium text-(--solus-text-primary)">
                {onePassword.status === "unreachable" ? "Solus cannot reach 1Password" : "Connect 1Password to use a reference"}
              </p>
              <p class="text-pretty text-chrome-dense text-(--solus-text-tertiary)">
                {onePassword.status === "unreachable" ? onePassword.reason : "The host reads the value from 1Password when you attach it."}
              </p>
            </div>
            {#if connectFlow.isOpen}
              <VaultOnePasswordConnect flow={connectFlow} app={host.value.onePasswordApp} />
            {:else}
              <div class="flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={connectFlow.isConnecting} onclick={() => connectFlow.start(onePassword, host.value?.onePasswordApp ?? null)}>
                  {connectFlow.isConnecting ? "Approve in 1Password…" : connectButtonText(onePassword, host.value.onePasswordApp)}
                </Button>
                <Button size="sm" variant="ghost" onclick={openSettings}>Vault settings</Button>
              </div>
            {/if}
            {#if connectFlow.error}
              <p role="alert" class="text-xs text-pretty text-destructive">{connectFlow.error}</p>
            {/if}
          {:else}
            <p class="text-pretty text-chrome-dense {reference.trim() && !isReferenceValid ? 'text-destructive' : 'text-(--solus-text-tertiary)'}">
              {reference.trim() && !isReferenceValid
                ? "Use the form op://vault/item/field."
                : "In 1Password, open a field’s menu and choose Copy Secret Reference. The host reads the value when you attach it."}
            </p>
          {/if}
        </div>
      {/if}

      {#if error || nameProblem}
        <p role="alert" class="shrink-0 border-t border-(--solus-container-border) px-4.5 py-2 text-chrome-dense text-pretty text-destructive">{error ?? nameProblem}</p>
      {/if}
      <div class="flex shrink-0 items-center gap-2.5 bg-(--solus-sidebar-bg) px-4.5 py-2.5">
        <label for="{id}-name" class="shrink-0 text-(--solus-text-secondary)">Attach as</label>
        <input
          id="{id}-name"
          value={name}
          oninput={(event) => (nameEdit = { key: choiceKey, value: event.currentTarget.value })}
          onkeydown={keydown}
          placeholder="SECRET_NAME"
          aria-invalid={!!nameProblem}
          autocomplete="off"
          spellcheck={false}
          disabled={mode === "item" ? !activeRow : false}
          class="h-7 min-w-0 flex-1 rounded-md bg-transparent px-1.5 -ml-1.5 font-mono text-insights-table/5 text-(--solus-text-primary) outline-none placeholder:text-(--solus-placeholder) hover:bg-(--solus-surface-hover) focus-visible:bg-(--solus-form-input-bg) focus-visible:ring-1 focus-visible:ring-(--solus-input-focus-border)"
        />
        <Button size="sm" class="shrink-0" disabled={!canAttach} aria-busy={isAttaching} onclick={() => void attach()}>
          {isAttaching ? "Attaching…" : "Attach"}<ReturnIcon size={14} aria-hidden="true" />
        </Button>
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
