<script lang="ts">
  /**
   * The desktop link page, step 1 (one-page-onboarding decision 12): whose
   * account the code links to, and what a link does. Nothing links until the
   * person clicks Link this computer.
   */
  import { LoaderCircle as SpinnerIcon, Lock as PrivateIcon, Sparkles as AgentsIcon, Unlink as UnlinkIcon } from "@lucide/svelte";
  import { linkComputerStore as link } from "./link-computer.store.svelte";

  const account = $derived(link.account);
  const directoryHost = $derived.by(() => {
    try {
      return new URL(link.request?.directoryUrl ?? "https://app.solus.sh").host;
    } catch {
      return "app.solus.sh";
    }
  });
</script>

<div class="flex items-center gap-3 py-2">
  <span class="flex size-8 shrink-0 items-center justify-center rounded-full bg-(--solus-accent-soft) text-[13px] font-semibold text-(--solus-accent)" aria-hidden="true">
    {#if link.phase === "checking"}
      <SpinnerIcon size={14} class="animate-spin motion-reduce:animate-none" />
    {:else}
      {account?.email.slice(0, 1).toUpperCase() ?? "?"}
    {/if}
  </span>
  <span class="flex min-w-0 flex-1 flex-col gap-px">
    <span class="truncate text-[14px] leading-5 font-medium text-(--solus-text-primary)">
      {#if link.phase === "checking"}
        {directoryHost}<span class="sr-only">, checking the link code</span>
      {:else}
        {account?.email ?? "Solus Cloud did not name the account"}
      {/if}
    </span>
    <span class="truncate text-[13px] leading-4.5 text-(--solus-text-tertiary)">
      {#if link.phase === "checking"}
        <span class="inline-block h-2.5 w-36 rounded-full bg-(--wash-2) align-middle" aria-hidden="true"></span>
      {:else}
        {account ? (account.organizationName ?? "Your personal account") : `The code is from ${directoryHost}`}
      {/if}
    </span>
  </span>
</div>
<ul class="m-0 flex list-none flex-col gap-2 p-0 pt-2 text-[13px] leading-4.5 text-(--solus-text-secondary)">
  <li class="flex items-center gap-3"><AgentsIcon size={15} class="shrink-0" aria-hidden="true" />Your agents can run here when you choose this computer.</li>
  <li class="flex items-center gap-3"><PrivateIcon size={15} class="shrink-0" aria-hidden="true" />Only you see it. You can share it with the organization later.</li>
  <li class="flex items-center gap-3"><UnlinkIcon size={15} class="shrink-0" aria-hidden="true" />Unlink it any time in Settings → Hosts.</li>
</ul>
{#if link.phase === "expired"}
  <p class="m-0 pt-3 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">This link code expired. Get a new code on Solus Cloud and open Solus again.</p>
{:else if link.phase === "used"}
  <p class="m-0 pt-3 text-[13px] leading-4.5 text-(--solus-text-tertiary)" role="status">This link code was already used.</p>
{:else if link.error}
  <p class="m-0 pt-3 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">{link.error}</p>
{/if}
