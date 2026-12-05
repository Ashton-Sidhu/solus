<script lang="ts">
  /** Settings → Vault (docs/plans/password-vault.md §10): the credentials that
   *  the machine owner of one host keeps for agents and apps. The items show
   *  names only; a value crosses the connection only for a reveal, a typed
   *  value, or an imported value. */
  import { untrack } from "svelte";
  import { KeyRound, ShieldAlert, ShieldCheck } from "@lucide/svelte";
  import type { VaultItem } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import VaultConnectDialog from "./VaultConnectDialog.svelte";
  import VaultDeleteDialog from "./VaultDeleteDialog.svelte";
  import VaultImportDialog from "./VaultImportDialog.svelte";
  import VaultItemDialog from "./VaultItemDialog.svelte";
  import VaultItemRow from "./VaultItemRow.svelte";
  import VaultLinkDialog from "./VaultLinkDialog.svelte";
  import { isWeakProtection, onePasswordStateText, protectionText } from "./lib/vault-copy";

  let { serverId }: { serverId: string } = $props();

  type OpenDialog =
    | { kind: "item"; item: VaultItem | null }
    | { kind: "delete"; item: VaultItem }
    | { kind: "connect" }
    | { kind: "link" }
    | { kind: "import"; source: "csv" | "1password" };

  // A dialog stays mounted after it closes, so it can animate out; each open mounts a new one.
  let dialog = $state<{ open: OpenDialog; sequence: number } | null>(null);
  let isDialogOpen = $state(false);
  let disconnectError = $state<string | null>(null);
  let isDisconnecting = $state(false);

  const vault = $derived(vaultStore.hosts.get(serverId));
  const vaultState = $derived(vault?.value ?? null);
  const onePassword = $derived(vaultState?.onePassword ?? null);

  $effect(() => {
    const targetServerId = serverId;
    untrack(() => void vaultStore.load(targetServerId));
  });

  function openDialog(open: OpenDialog) {
    dialog = { open, sequence: (dialog?.sequence ?? 0) + 1 };
    isDialogOpen = true;
  }

  async function disconnect() {
    if (isDisconnecting) return;
    isDisconnecting = true;
    disconnectError = null;
    try {
      await vaultStore.disconnectOnePassword(serverId);
    } catch (cause) {
      disconnectError = errorText(cause);
    } finally {
      isDisconnecting = false;
    }
  }
</script>

{#snippet itemActions()}
  <div class="flex items-center gap-1.5">
    <Button variant="ghost" size="sm" onclick={() => openDialog({ kind: "import", source: "csv" })}>Import CSV</Button>
    <Button variant="outline" size="sm" onclick={() => openDialog({ kind: "item", item: null })}>Add item</Button>
  </div>
{/snippet}

{#if vault?.status === "refused"}
  <p class="text-pretty text-workspace-chrome text-muted-foreground">Only the owner of this host has a vault here.</p>
{:else if !vaultState && vault?.status === "error"}
  <div class="flex flex-col items-start gap-3">
    <p role="alert" class="text-pretty text-workspace-chrome text-destructive">Could not load the vault: {vault.error}</p>
    <Button variant="outline" size="sm" onclick={() => void vaultStore.load(serverId, { force: true })}>Try again</Button>
  </div>
{:else if !vaultState}
  <ContentSkeleton label="Loading the vault" />
{:else}
  <!-- The page's status lines: a failed reload, then what keeps the values. -->
  <div class="flex flex-col gap-2">
    {#if vault?.status === "error"}
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p role="alert" class="text-pretty text-xs text-destructive">Could not load the vault again: {vault.error}</p>
        <Button variant="ghost" size="sm" onclick={() => void vaultStore.load(serverId, { force: true })}>Try again</Button>
      </div>
    {/if}
    <p class="flex max-w-xl items-start gap-2 text-pretty text-[13px] leading-[1.45] {isWeakProtection(vaultState.protection) ? 'text-(--warning)' : 'text-(--solus-text-secondary)'}">
      {#if isWeakProtection(vaultState.protection)}
        <ShieldAlert size={15} class="mt-px shrink-0" aria-hidden="true" />
      {:else}
        <ShieldCheck size={15} class="mt-px shrink-0" aria-hidden="true" />
      {/if}
      <span>{protectionText(vaultState.protection)}</span>
    </p>
  </div>

  <SettingsSection label="Items" description="Agents ask for an item by name, and you choose on the card. An item with “Always allow agents” on needs no card." action={vaultState.items.length > 0 ? itemActions : undefined}>
    {#each vaultState.items as item (item.id)}
      <VaultItemRow {serverId} {item} onEdit={(target) => openDialog({ kind: "item", item: target })} onDelete={(target) => openDialog({ kind: "delete", item: target })} />
    {:else}
      <div class="flex flex-col items-center gap-3 px-4 py-8 text-center">
        <KeyRound size={20} class="text-muted-foreground" aria-hidden="true" />
        <div class="flex flex-col gap-1">
          <p class="text-sm font-medium text-foreground">No items yet</p>
          <p class="max-w-sm text-pretty text-chrome-dense text-muted-foreground">Add a credential, or import a CSV export from a password manager.</p>
        </div>
        {@render itemActions()}
      </div>
    {/each}
  </SettingsSection>

  {#if onePassword}
    <SettingsSection label="1Password">
      <SettingsRow label="Connection" description={onePasswordStateText(onePassword)}>
        {#snippet control()}
          <div class="flex flex-wrap items-center gap-1.5">
            {#if onePassword.status === "connected"}
              <Button variant="outline" size="sm" onclick={() => openDialog({ kind: "link" })}>Link item</Button>
              <Button variant="ghost" size="sm" onclick={() => openDialog({ kind: "import", source: "1password" })}>Import items</Button>
            {:else}
              <Button variant="outline" size="sm" onclick={() => openDialog({ kind: "connect" })}>{onePassword.status === "unreachable" ? "Connect again" : "Connect"}</Button>
            {/if}
            {#if onePassword.status !== "not-connected"}
              <Button variant="ghost" size="sm" disabled={isDisconnecting} onclick={() => void disconnect()}>Disconnect</Button>
            {/if}
          </div>
        {/snippet}
        {#snippet body()}
          {#if onePassword.status === "unreachable" || disconnectError}
            <p role="alert" class="mt-2 text-pretty text-xs {disconnectError ? 'text-destructive' : 'text-(--warning)'}">
              {disconnectError ?? "Linked items cannot give values until 1Password answers again."}
            </p>
          {/if}
        {/snippet}
      </SettingsRow>
    </SettingsSection>
  {/if}
{/if}

{#if dialog}
  {#key dialog.sequence}
    {@const open = dialog.open}
    {#if open.kind === "item"}
      <VaultItemDialog bind:isOpen={isDialogOpen} {serverId} item={open.item} />
    {:else if open.kind === "delete"}
      <VaultDeleteDialog bind:isOpen={isDialogOpen} {serverId} item={open.item} />
    {:else if open.kind === "connect"}
      <VaultConnectDialog bind:isOpen={isDialogOpen} {serverId} />
    {:else if open.kind === "link"}
      <VaultLinkDialog bind:isOpen={isDialogOpen} {serverId} items={vaultState?.items ?? []} />
    {:else}
      <VaultImportDialog bind:isOpen={isDialogOpen} {serverId} source={open.source} />
    {/if}
  {/key}
{/if}
