<script lang="ts">
  import { Trash2 } from "@lucide/svelte";
  import type { BrowserAccounts, PasswordAction } from "@solus/contracts/browser-passwords";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { vaultStore } from "../../contexts/vault/vault.store.svelte";

  let { serverId, pageKey, origin }: {
    serverId: string;
    pageKey: string;
    origin: string;
  } = $props();
  const choices = $derived(vaultStore.items(serverId).filter(item => item.fieldNames.some(field => field.toLowerCase() === "password")));
  let saved = $state<BrowserAccounts>();
  let account = $state("");
  let password = $state("");
  let itemId = $state("");
  let error = $state("");
  let busy = $state(false);
  let sequence = 0;

  async function run(action: PasswordAction) {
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
    void vaultStore.load(serverId);
    void run({ kind: "list" });
    return () => { sequence++; };
  });
</script>

<p class="mb-2 font-medium break-all">{origin}</p>
<p class="text-chrome-dense mb-2 text-(--solus-text-secondary)">Agents with access to this tab can read filled passwords. Use a test account.</p>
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
