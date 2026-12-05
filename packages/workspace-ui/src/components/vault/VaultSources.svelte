<script lang="ts">
  import { Ellipsis, Link2, ShieldAlert, ShieldCheck } from "@lucide/svelte";
  import type { VaultState } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { RowCard } from "../ui/row-card";
  import VaultOnePasswordConnect from "./VaultOnePasswordConnect.svelte";
  import { connectButtonText, OnePasswordConnectFlow } from "./lib/one-password-connect.svelte";
  import { isWeakProtection, onePasswordCardText, protectionText, protectionTitle } from "./lib/vault-copy";

  interface Props {
    serverId: string;
    vault: VaultState;
    onLink: () => void;
    onImport: () => void;
  }

  let { serverId, vault, onLink, onImport }: Props = $props();

  const connectFlow = new OnePasswordConnectFlow(() => serverId);

  let disconnectError = $state<string | null>(null);
  let isDisconnecting = $state(false);
  const onePassword = $derived(vault.onePassword);
  const isWeak = $derived(isWeakProtection(vault.protection));
  const linkedCount = $derived(vault.items.filter((item) => item.kind === "linked").length);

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

<div class="grid gap-3 @min-[40rem]/pane:grid-cols-2">
  <RowCard>
    <div class="flex h-full min-w-0 items-start gap-3 px-4 py-3.5">
      {#if isWeak}
        <ShieldAlert size={16} class="mt-0.5 shrink-0 text-(--warning)" aria-hidden="true" />
      {:else}
        <ShieldCheck size={16} class="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      {/if}
      <div class="flex min-w-0 flex-col gap-0.5">
        <p class="truncate text-sm font-medium text-foreground">{protectionTitle(vault.protection)}</p>
        <p class="text-pretty text-chrome-dense {isWeak ? 'text-(--warning)' : 'text-muted-foreground'}">{protectionText(vault.protection)}</p>
      </div>
    </div>
  </RowCard>
  <RowCard>
    <div class="flex h-full min-w-0 items-start gap-3 py-3.5 pr-2.5 pl-4">
      <Link2 size={16} class="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <p class="truncate text-sm font-medium text-foreground">1Password</p>
        <p class="text-pretty text-chrome-dense {onePassword.status === 'unreachable' ? 'text-(--warning)' : 'text-muted-foreground'}">
          {onePasswordCardText(onePassword, linkedCount, vault.onePasswordApp)}
        </p>
        {#if disconnectError}
          <p role="alert" class="text-pretty text-xs text-destructive">{disconnectError}</p>
        {/if}
        {#if connectFlow.isOpen && onePassword.status !== "connected"}
          <div class="mt-2.5">
            <VaultOnePasswordConnect flow={connectFlow} app={vault.onePasswordApp} />
          </div>
        {/if}
      </div>
      <div class="flex shrink-0 items-center gap-0.5">
        {#if onePassword.status === "connected"}
          <Button variant="ghost" size="sm" onclick={onLink}>Link item</Button>
        {:else if !connectFlow.isOpen}
          <Button variant="outline" size="sm" disabled={connectFlow.isConnecting} onclick={() => connectFlow.start(onePassword, vault.onePasswordApp)}>
            {connectFlow.isConnecting ? "Approve in 1Password…" : connectButtonText(onePassword, vault.onePasswordApp)}
          </Button>
        {/if}
        {#if onePassword.status !== "not-connected"}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              {#snippet child({ props })}
                <Button {...props} variant="ghost" size="icon-sm" class="text-muted-foreground pointer-coarse:tap-area" aria-label="More 1Password actions"><Ellipsis size={16} /></Button>
              {/snippet}
            </DropdownMenu.Trigger>
            <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(13rem,calc(100vw-2rem))]">
              {#if onePassword.status === "connected"}
                <DropdownMenu.Item onSelect={onImport}>Import items</DropdownMenu.Item>
                <DropdownMenu.Separator />
              {/if}
              <DropdownMenu.Item variant="destructive" disabled={isDisconnecting} onSelect={() => void disconnect()}>Disconnect</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        {/if}
      </div>
    </div>
  </RowCard>
</div>
