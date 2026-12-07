<script lang="ts">
  import { ArrowUpRight, ChevronRight } from "@lucide/svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { on } from "svelte/events";
  import { isOnePasswordServiceAccountToken, ONE_PASSWORD_DOWNLOAD_URL, ONE_PASSWORD_SERVICE_ACCOUNT_URL, type OnePasswordApp } from "@solus/contracts/vault-items";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import type { OnePasswordConnectFlow } from "./lib/one-password-connect.svelte";

  interface Props {
    flow: OnePasswordConnectFlow;
    app: OnePasswordApp | null;
  }

  let { flow, app }: Props = $props();

  let token = $state("");
  let account = $state("");
  let isChecking = $state(false);
  const view = $derived(flow.shownMethod(app));

  async function connectToken(value: string) {
    if (!value.trim()) return;
    if (await flow.connect({ mode: "service-account", token: value.trim() })) token = "";
  }

  function pasteToken(event: ClipboardEvent) {
    const text = event.clipboardData?.getData("text") ?? "";
    if (!isOnePasswordServiceAccountToken(text)) return;
    event.preventDefault();
    token = text.trim();
    void connectToken(token);
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (view === "token") void connectToken(token);
    else if (view === "app" && account.trim()) void flow.connect({ mode: "desktop", account: account.trim() });
  }

  async function checkAgain() {
    if (isChecking) return;
    isChecking = true;
    await flow.checkAgain();
    isChecking = false;
    if (!app?.installed) flow.error = "Solus does not find the 1Password app on this computer yet.";
  }

  function keydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || flow.isConnecting) return;
    event.stopPropagation();
    flow.close();
  }
</script>

<form class="flex flex-col gap-2" onsubmit={submit} {@attach (form) => on(form, "keydown", keydown)}>
  {#if view === "install"}
    <p class="text-pretty text-chrome-dense text-muted-foreground">
      Install the 1Password app on this computer to connect with Touch ID. You need no token. Then, in 1Password, turn on Settings › Developer › “Integrate with other apps”.
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" onclick={() => void localApi.openExternal(ONE_PASSWORD_DOWNLOAD_URL)} {@attach (el: HTMLElement) => el.focus({ preventScroll: true })}>
        Get 1Password<ArrowUpRight size={14} aria-hidden="true" />
      </Button>
      <Button type="button" variant="outline" size="sm" disabled={isChecking} onclick={() => void checkAgain()}>{isChecking ? "Checking…" : "I installed it"}</Button>
      <Button type="button" variant="ghost" size="sm" onclick={() => flow.close()}>Cancel</Button>
    </div>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-chrome-dense">
      <button type="button" class="text-foreground underline decoration-(--hairline-strongest) underline-offset-4 hover:decoration-current" onclick={() => flow.use("token")}>Use a service account token</button>
    </div>
  {:else if view === "app"}
    {#if app && app.accounts.length > 1}
      <div class="flex flex-col gap-1" role="group" aria-label="1Password accounts">
        {#each app.accounts as choice, index (choice.id)}
          <button
            type="button"
            class="flex min-w-0 items-center gap-3 overflow-hidden rounded-lg px-3 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-60 pointer-coarse:min-h-11"
            disabled={flow.isConnecting}
            {@attach (el) => { if (index === 0) el.focus({ preventScroll: true }); }}
            onclick={() => void flow.connect({ mode: "desktop", account: choice.id })}
          >
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-sm text-foreground">{choice.address}</span>
              <span class="truncate text-chrome-dense text-muted-foreground">{choice.email}</span>
            </span>
            <ChevronRight size={16} class="shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        {/each}
      </div>
    {:else}
      <div class="flex min-w-0 items-center gap-2">
        <Input bind:value={account} autofocus aria-label="1Password account" placeholder="Account name, as the 1Password sidebar shows it" autocomplete="off" spellcheck={false} disabled={flow.isConnecting} class="min-w-0 flex-1" />
        <Button type="submit" size="sm" class="shrink-0" disabled={flow.isConnecting || !account.trim()}>{flow.isConnecting ? "Connecting…" : "Connect"}</Button>
        <Button type="button" variant="ghost" size="sm" class="shrink-0" disabled={flow.isConnecting} onclick={() => flow.close()}>Cancel</Button>
      </div>
    {/if}
    {#if flow.isConnecting}
      <p class="text-pretty text-chrome-dense text-muted-foreground">Approve Solus in 1Password.</p>
    {/if}
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-chrome-dense">
      <button type="button" class="text-foreground underline decoration-(--hairline-strongest) underline-offset-4 hover:decoration-current disabled:opacity-60" disabled={flow.isConnecting} onclick={() => flow.use("token")}>Use a service account token</button>
      {#if app && app.accounts.length > 1}
        <Button type="button" variant="ghost" size="sm" class="ml-auto" disabled={flow.isConnecting} onclick={() => flow.close()}>Cancel</Button>
      {/if}
    </div>
  {:else}
    <div class="flex min-w-0 items-center gap-2">
      <Input
        bind:value={token}
        type="password"
        autofocus
        aria-label="Service account token"
        placeholder="Paste a service account token"
        autocomplete="off"
        spellcheck={false}
        disabled={flow.isConnecting}
        onpaste={pasteToken}
        class="min-w-0 flex-1"
      />
      <Button type="submit" size="sm" class="shrink-0" disabled={flow.isConnecting || !token.trim()}>{flow.isConnecting ? "Connecting…" : "Connect"}</Button>
      <Button type="button" variant="ghost" size="sm" class="shrink-0" disabled={flow.isConnecting} onclick={() => flow.close()}>Cancel</Button>
    </div>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-chrome-dense">
      <button type="button" class="inline-flex items-center gap-1 text-foreground underline decoration-(--hairline-strongest) underline-offset-4 hover:decoration-current" onclick={() => void localApi.openExternal(ONE_PASSWORD_SERVICE_ACCOUNT_URL)}>
        Make a service account in 1Password<ArrowUpRight size={12} aria-hidden="true" />
      </button>
      {#if app}
        <button type="button" class="text-foreground underline decoration-(--hairline-strongest) underline-offset-4 hover:decoration-current disabled:opacity-60" disabled={flow.isConnecting} onclick={() => flow.use(app.installed ? "app" : "install")}>
          {app.installed ? "Use the 1Password app" : "Connect with Touch ID instead"}
        </button>
      {/if}
    </div>
  {/if}

  {#if flow.error}
    <p role="alert" class="text-pretty text-chrome-dense text-destructive">{flow.error}</p>
  {/if}
</form>
