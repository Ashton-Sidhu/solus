<script lang="ts">
  import type { BrowserBasicAuthChallenge } from "@solus/contracts/browser-types";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";

  let { pageKey, challenge }: { pageKey: string; challenge: BrowserBasicAuthChallenge } = $props();
  let form = $state<HTMLFormElement | null>(null);
  let busy = $state(false);
  let failed = $state(false);

  async function answer(accept: boolean) {
    if (busy || !form) return;
    busy = true;
    failed = false;
    const fields = accept ? new FormData(form) : null;
    form.reset();
    const { id, origin } = challenge;
    try {
      if (await browserStore.answerBasicAuth(pageKey, {
        id,
        origin,
        credentials: fields ? {
          username: String(fields.get("username") ?? ""),
          password: String(fields.get("password") ?? ""),
        } : null,
      })) return;
    } catch {
      // Show a fixed error. The credential reply stays in the host RPC.
    }
    failed = true;
    busy = false;
  }
</script>

<div
  class="absolute inset-x-0 top-3 z-20 flex justify-center px-3"
  role="alertdialog"
  tabindex="-1"
  aria-label="Sign in to this page"
  onkeydown={(event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    void answer(false);
  }}
>
  <form
    bind:this={form}
    autocomplete="off"
    class="text-workspace-chrome flex w-[min(24rem,100%)] flex-col gap-2.5 rounded-[14px] bg-[var(--popover)] p-3.5 shadow-[shadow:0_0_0_0.5px_var(--hairline-strongest),0_0.5rem_1rem_-0.5rem_rgba(0,0,0,0.18),0_2rem_3rem_-1.5rem_rgba(0,0,0,0.34)]"
    onsubmit={(event) => {
      event.preventDefault();
      void answer(true);
    }}
  >
    <p class="font-medium text-(--solus-text-primary)">Sign in to this page</p>
    <p class="break-all text-(--solus-text-secondary)">{challenge.origin}</p>
    {#if challenge.realm}
      <p class="line-clamp-2 break-all text-(--solus-text-secondary)">{challenge.realm}</p>
    {/if}
    <label class="flex flex-col gap-1">
      Username
      <!-- svelte-ignore a11y_autofocus -->
      <Input name="username" autofocus disabled={busy} maxlength={4096} spellcheck={false} />
    </label>
    <label class="flex flex-col gap-1">
      Password
      <Input name="password" type="password" disabled={busy} maxlength={4096} />
    </label>
    {#if failed}
      <p role="alert">Could not answer the sign-in request.</p>
    {/if}
    <div class="flex items-center justify-end gap-1.5 pt-0.5">
      <Button type="button" variant="ghost" size="sm" disabled={busy} onclick={() => void answer(false)}>Dismiss</Button>
      <Button type="submit" size="sm" disabled={busy}>Sign in</Button>
    </div>
  </form>
</div>
