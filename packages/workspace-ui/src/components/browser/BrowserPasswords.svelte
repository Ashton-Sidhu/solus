<script lang="ts">
  import { KeyRound, Trash2 } from "@lucide/svelte";
  import { loginOrigin, type BrowserAccounts, type PasswordAction } from "@solus/contracts/browser-passwords";
  import type { BrowserPage } from "@solus/contracts/browser-types";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { vaultStore } from "../../contexts/vault/vault.store.svelte";
  import * as Popover from "../ui/popover";

  let { page, serverId, pageKey, signIn }: {
    page: BrowserPage;
    serverId: string;
    pageKey: string;
    signIn: () => void;
  } = $props();
  const origin = $derived(loginOrigin(page.url));
  const choices = $derived(vaultStore.items(serverId).filter(item => item.fieldNames.some(field => field.toLowerCase() === "password")));
  let open = $state(false);
  let saved = $state<BrowserAccounts>();
  let account = $state("");
  let password = $state("");
  let itemId = $state("");
  let error = $state("");
  let busy = $state(false);
  let sequence = 0;

  async function run(action: PasswordAction) {
    if (!origin) return;
    const current = ++sequence;
    error = "";
    busy = true;
    password = "";
    try {
      const result = await browserStore.passwords(pageKey, origin, action);
      if (current === sequence) saved = result;
    } catch (cause) {
      if (current === sequence) error = cause instanceof Error ? cause.message : "Sign-in failed";
    } finally {
      if (current === sequence) busy = false;
    }
  }

  $effect(() => {
    account = "";
    password = "";
    itemId = "";
    saved = undefined;
    error = "";
    if (open && page.loginOnly && origin) {
      void vaultStore.load(serverId);
      void run({ kind: "list" });
    }
    return () => { sequence++; };
  });
</script>

{#if page.loginOnly}
  <Popover.Root bind:open>
    <Popover.Trigger class="text-workspace-chrome flex h-7 items-center gap-1 rounded-lg bg-[var(--wash-2)] px-2 font-medium">
      <KeyRound class="size-3.5" /> Passwords
    </Popover.Trigger>
    <Popover.Content align="end" class="text-workspace-chrome max-h-[70vh] w-[min(23rem,90vw)] overflow-y-auto p-3">
      <p class="mb-2 font-medium break-all">{origin ?? "Open an HTTPS website to fill passwords."}</p>
      <p class="text-chrome-dense mb-2 text-(--solus-text-secondary)">Browser tools are paused for this profile. Close all sign-in tabs to resume.</p>
      {#if saved}
        {#each saved.accounts as name}
          <div class="flex items-center gap-2">
            <button class="min-w-0 flex-1 truncate rounded-lg p-2 text-left hover:bg-[var(--wash-2)]" disabled={busy} onclick={() => run({ kind: "fill", account: name })}>Fill {name}</button>
            <button disabled={busy} aria-label="Remove {name}" onclick={() => run({ kind: "remove", account: name })}><Trash2 class="size-4" /></button>
          </div>
        {/each}
        {#if !saved.never}
          <form class="my-2 flex flex-col gap-2" onsubmit={(event) => { event.preventDefault(); void run(itemId ? { kind: "link", account, itemId } : { kind: "save", account, password }); }}>
            <input class="rounded-lg bg-[var(--wash-1)] p-2" required autocomplete="off" maxlength="512" placeholder="Username or email" aria-label="Username or email" bind:value={account} />
            {#if choices.length}
              <select class="rounded-lg bg-[var(--wash-1)] p-2" aria-label="Password source" bind:value={itemId}>
                <option value="">Save in browser</option>
                {#each choices as item}<option value={item.id}>Vault · {item.name}</option>{/each}
              </select>
            {/if}
            {#if !itemId}
              <input class="rounded-lg bg-[var(--wash-1)] p-2" required type="password" autocomplete="off" maxlength="4096" placeholder="Password" aria-label="Password" bind:value={password} />
            {/if}
            <div class="flex justify-between gap-2">
              <button class="rounded-lg bg-[var(--wash-2)] px-3 py-1.5" disabled={busy}>{saved.accounts.includes(account.trim()) ? "Update" : itemId ? "Link login" : "Save login"}</button>
              {#if !itemId}<button type="button" disabled={busy || !account.trim()} onclick={() => run({ kind: "generate", account })}>Generate and fill</button>{/if}
            </div>
          </form>
        {/if}
        <button class="py-2 text-(--solus-text-secondary)" disabled={busy} onclick={() => run({ kind: "never", enabled: !saved?.never })}>{saved.never ? "Allow saving on this site" : "Never save on this site"}</button>
      {/if}
      <p aria-live="polite">{error || (busy ? "Working…" : saved?.message ?? "")}</p>
    </Popover.Content>
  </Popover.Root>
{:else if origin}
  <button class="flex size-6.5 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) hover:bg-[var(--wash-2)]" title="Open a separate sign-in tab and pause browser tools" aria-label="Sign in privately" onclick={signIn}><KeyRound class="size-4" /></button>
{/if}
