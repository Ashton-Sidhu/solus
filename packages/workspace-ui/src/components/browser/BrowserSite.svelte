<script lang="ts">
  import { Lock, LockOpen } from "@lucide/svelte";
  import type { SiteChange, SitePermissions } from "@solus/contracts/browser-types";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import * as Popover from "../ui/popover";

  let { pageKey, secure }: { pageKey: string; secure: boolean } = $props();
  let site = $state<SitePermissions | null>();
  let error = $state("");
  let pending = $state(false);
  const devices = ["camera", "microphone", "clipboard"] as const;

  async function load(change?: SiteChange) {
    pending = true;
    error = "";
    try {
      site = await browserStore.sitePermissions(pageKey, change);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Site settings unavailable";
    } finally {
      pending = false;
    }
  }
</script>

<Popover.Root onOpenChange={(open) => { if (open) void load(); }}>
  <Popover.Trigger class="flex size-6 shrink-0 items-center justify-center rounded-full text-(--solus-text-secondary) hover:bg-[var(--wash-2)]" aria-label="Site information and permissions">
    {#if secure}<Lock class="size-3.5" />{:else}<LockOpen class="size-3.5" />{/if}
  </Popover.Trigger>
  <Popover.Content align="start" class="text-workspace-chrome flex w-[min(20rem,90vw)] flex-col gap-2 p-3">
    <strong class="break-all">{site?.origin ?? "Site information"}</strong>
    <p class="text-(--solus-text-secondary)">{secure ? "HTTPS" : "This address does not use HTTPS."}</p>
    {#if site}
      {#each devices as device}
        <div class="flex items-center gap-3">
          <span class="flex-1 capitalize">{device}</span>
          <span class="capitalize text-(--solus-text-secondary)">{site[device]}</span>
          <button class="rounded-md bg-[var(--wash-1)] px-2 py-1" disabled={pending} onclick={() => site && load({ origin: site.origin, device, decision: site[device] === "block" ? "ask" : "block" })}>{site[device] === "block" ? "Ask" : "Block"}</button>
        </div>
      {/each}
      <button class="mt-1 text-left" disabled={pending} onclick={() => site && load({ origin: site.origin, device: "all", decision: "ask" })}>Reset site permissions</button>
    {:else if !error}
      <p>{pending ? "Loading…" : "This host does not offer site permissions."}</p>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
  </Popover.Content>
</Popover.Root>
