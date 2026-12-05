<script lang="ts">
  import { ArrowRight, Download, Link2, Lock, Plus, ShieldAlert, ShieldCheck } from "@lucide/svelte";
  import type { OnePasswordApp, VaultOnePasswordState, VaultProtection } from "@solus/contracts/vault-items";
  import { Button } from "../ui/button";
  import { RowCard } from "../ui/row-card";
  import VaultOnePasswordConnect from "./VaultOnePasswordConnect.svelte";
  import { connectButtonText, OnePasswordConnectFlow } from "./lib/one-password-connect.svelte";
  import { isWeakProtection, protectionText } from "./lib/vault-copy";

  interface Props {
    serverId: string;
    protection: VaultProtection;
    onePassword: VaultOnePasswordState;
    onePasswordApp: OnePasswordApp | null;
    onAdd: () => void;
    onLink: () => void;
    onImportFile: () => void;
  }

  let { serverId, protection, onePassword, onePasswordApp, onAdd, onLink, onImportFile }: Props = $props();

  const connectFlow = new OnePasswordConnectFlow(() => serverId);

  const isWeak = $derived(isWeakProtection(protection));
</script>

<div class="flex flex-col gap-5">
  <div class="flex flex-col gap-3 rounded-2xl bg-[var(--wash-1)] p-6 @max-[30rem]/pane:p-4">
    <div class="flex flex-wrap items-center gap-2 text-xs" aria-hidden="true">
      <span class="rounded-full bg-background px-2.5 py-1 text-(--solus-text-secondary) shadow-[0_0_0_0.5px_var(--hairline-strongest)]">Agent asks</span>
      <ArrowRight size={14} class="text-muted-foreground" />
      <span class="inline-flex items-center gap-1 rounded-full bg-foreground px-2.5 py-1 text-background"><Lock size={11} />Stripe</span>
      <ArrowRight size={14} class="text-muted-foreground" />
      <span class="rounded-full bg-background px-2.5 py-1 text-(--solus-text-secondary) shadow-[0_0_0_0.5px_var(--hairline-strongest)]">One-use reference</span>
    </div>
    <h3 class="text-lg font-semibold tracking-[-0.01em] text-balance text-foreground">Type a key once. Your agents ask for it by name after that.</h3>
    <p class="max-w-xl text-pretty text-[13px] leading-[1.45] text-(--solus-text-secondary)">
      An agent never sees the vault. It asks for “Stripe”, you choose the item on the card, and the agent gets a one-use reference, not the value.
    </p>
  </div>

  <RowCard>
    <div class="flex min-w-0 items-center gap-3 px-4 py-3">
      <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--wash-2)] text-muted-foreground"><Plus size={16} aria-hidden="true" /></span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <p class="text-sm font-medium text-foreground">Add an item</p>
        <p class="text-pretty text-chrome-dense text-muted-foreground">A name and its fields. Values stay on this host.</p>
      </div>
      <Button size="sm" class="shrink-0" onclick={onAdd}>Add item</Button>
    </div>
    <div class="flex min-w-0 flex-col gap-3 px-4 py-3">
      <div class="flex min-w-0 items-center gap-3">
        <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--wash-2)] text-muted-foreground"><Link2 size={16} aria-hidden="true" /></span>
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <p class="text-sm font-medium text-foreground">{onePassword.status === "connected" ? "Link a 1Password item" : "Connect 1Password"}</p>
          <p class="text-pretty text-chrome-dense {onePassword.status === 'unreachable' ? 'text-(--warning)' : 'text-muted-foreground'}">
            {onePassword.status === "unreachable" ? `Cannot reach 1Password: ${onePassword.reason}` : onePasswordApp?.installed && onePassword.status === "not-connected" ? "The 1Password app is on this computer. Connect it, and agents can use your items. The values stay in 1Password." : "Link items. The values stay in 1Password, and the host reads them at each use."}
          </p>
        </div>
        {#if onePassword.status === "connected"}
          <Button variant="outline" size="sm" class="shrink-0" onclick={onLink}>Link item</Button>
        {:else if !connectFlow.isOpen}
          <Button variant={onePasswordApp?.installed ? "default" : "outline"} size="sm" class="shrink-0" disabled={connectFlow.isConnecting} onclick={() => connectFlow.start(onePassword, onePasswordApp)}>
            {connectFlow.isConnecting ? "Approve in 1Password…" : connectButtonText(onePassword, onePasswordApp)}
          </Button>
        {/if}
      </div>
      {#if connectFlow.isOpen && onePassword.status !== "connected"}
        <div class="pl-11">
          <VaultOnePasswordConnect flow={connectFlow} app={onePasswordApp} />
        </div>
      {/if}
    </div>
    <div class="flex min-w-0 items-center gap-3 px-4 py-3">
      <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--wash-2)] text-muted-foreground"><Download size={16} aria-hidden="true" /></span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <p class="text-sm font-medium text-foreground">Import a file</p>
        <p class="text-pretty text-chrome-dense text-muted-foreground">A CSV export from 1Password, Bitwarden, LastPass, Chrome, or Safari. This device reads the file.</p>
      </div>
      <Button variant="outline" size="sm" class="shrink-0" onclick={onImportFile}>Import</Button>
    </div>
  </RowCard>

  <p class="flex max-w-xl items-start gap-2 text-pretty text-chrome-dense {isWeak ? 'text-(--warning)' : 'text-muted-foreground'}">
    {#if isWeak}
      <ShieldAlert size={14} class="mt-px shrink-0" aria-hidden="true" />
    {:else}
      <ShieldCheck size={14} class="mt-px shrink-0" aria-hidden="true" />
    {/if}
    <span>{protectionText(protection)} Only the owner of this host can open this vault.</span>
  </p>
</div>
