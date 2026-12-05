<script lang="ts">
  /** Connects 1Password (docs/plans/password-vault.md §5.1): a service account
   *  token works on every host and from every device; desktop sign-in works
   *  only at the host machine itself, where the 1Password app shows its prompt. */
  import type { OnePasswordMode } from "@solus/contracts/vault-items";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import * as Tabs from "../ui/tabs";
  import VaultDialog from "./VaultDialog.svelte";

  interface Props {
    isOpen: boolean;
    serverId: string;
  }

  let { isOpen = $bindable(), serverId }: Props = $props();

  let mode = $state<OnePasswordMode>("service-account");
  let token = $state("");
  let account = $state("");
  let error = $state<string | null>(null);
  let isConnecting = $state(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (isConnecting) return;
    const value = mode === "service-account" ? token.trim() : account.trim();
    if (!value) {
      error = mode === "service-account" ? "Paste a service account token." : "Enter the account name.";
      return;
    }
    isConnecting = true;
    error = null;
    try {
      await vaultStore.connectOnePassword(serverId, mode === "service-account" ? { mode, token: value } : { mode, account: value });
      token = "";
      isOpen = false;
    } catch (cause) {
      error = errorText(cause);
    } finally {
      isConnecting = false;
    }
  }
</script>

<VaultDialog bind:isOpen title="Connect 1Password" description="Link items from 1Password. Their values stay in 1Password, and this host reads them at each use.">
  <form class="flex flex-col gap-4" onsubmit={submit}>
    <Tabs.Root bind:value={() => mode, (next) => { mode = next === "desktop" ? "desktop" : "service-account"; error = null; }}>
      <Tabs.List class="w-full">
        <Tabs.Trigger value="service-account">Service account</Tabs.Trigger>
        <Tabs.Trigger value="desktop">1Password app</Tabs.Trigger>
      </Tabs.List>
    </Tabs.Root>

    {#if mode === "service-account"}
      <label class="flex flex-col gap-1.5">
        <span class="font-medium text-foreground">Service account token</span>
        <Input bind:value={token} type="password" data-dialog-start placeholder="ops_…" autocomplete="off" spellcheck={false} />
        <span class="text-pretty text-xs text-muted-foreground">Works on every host and from every device, also when nobody is at the computer.</span>
      </label>
    {:else}
      <label class="flex flex-col gap-1.5">
        <span class="font-medium text-foreground">Account</span>
        <Input bind:value={account} data-dialog-start placeholder="my.1password.com" autocomplete="off" spellcheck={false} />
        <span class="text-pretty text-xs text-muted-foreground">
          Works only at the host machine itself. The 1Password app must run on it, with "Integrate with other apps" on in its Developer settings. It asks you to approve each sign-in.
        </span>
      </label>
    {/if}

    {#if error}
      <p role="alert" class="text-pretty text-xs text-destructive">{error}</p>
    {/if}
    <div class="flex justify-end gap-2">
      <Button type="button" variant="ghost" size="sm" onclick={() => (isOpen = false)}>Cancel</Button>
      <Button type="submit" size="sm" disabled={isConnecting}>{isConnecting ? "Connecting…" : "Connect"}</Button>
    </div>
  </form>
</VaultDialog>
