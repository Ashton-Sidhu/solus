<script lang="ts">
  /**
   * The Agents step of the cloud flow (docs/plans/one-page-onboarding.md
   * decision 5): the account's agent seats, which every cloud host uses. Each
   * agent signs in on this page: the provider's page opens in a small window,
   * Claude Code and Antigravity give back a code to paste here, Codex shows a
   * device code to enter there. The login goes to the account vault, and the row
   * turns to a check the moment it is there.
   */
  import { onMount } from "svelte";
  import { cloudAgentSeatsStore as seats } from "../../contexts/seats/cloud-agent-seats.store.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { copyText } from "../../lib/toasts";
  import { SETUP_PROVIDERS, seatProviderFor } from "../servers/lib/host-onboarding";
  import AgentRow from "./AgentRow.svelte";
  import { cloudAgentTrailing } from "./lib/agent-rows";
  import { openSignInWindow } from "./lib/sign-in-popup";
  import type { SeatProvider } from "@solus/contracts/seats";

  const codes = $state<Partial<Record<SeatProvider, string>>>({});

  onMount(() => seats.watch());

  function signIn(provider: SeatProvider) {
    codes[provider] = "";
    void seats.signIn(provider, openSignInWindow());
  }

  function showWindow(provider: SeatProvider, url: string) {
    seats.useSignInWindow(provider, openSignInWindow(url));
  }

  function sendCode(event: SubmitEvent, provider: SeatProvider) {
    event.preventDefault();
    void seats.sendSignInCode(provider, codes[provider] ?? "");
  }

  /** The code field takes focus when it appears: the next thing to do is paste. */
  function focusField(node: HTMLInputElement) {
    node.focus();
  }
</script>

{#if seats.error && seats.seats === null}
  <div class="flex min-h-12 items-center gap-3.5">
    <span class="w-5 shrink-0"></span>
    <p class="m-0 min-w-0 flex-1 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">{seats.error}</p>
    <Button variant="outline" size="sm" class="h-7.5 rounded-md px-3 text-[13px]" onclick={() => void seats.refresh()}>Try again</Button>
  </div>
{:else}
  {#each SETUP_PROVIDERS as provider (provider.id)}
    {@const seatProvider = seatProviderFor(provider.id)}
    {@const signInState = seats.signIns.get(seatProvider)}
    <AgentRow
      agent={provider.id}
      name={provider.label}
      detail={signInState?.step === "failed" ? signInState.message : ""}
      trailing={cloudAgentTrailing(seats.connected(seatProvider), signInState)}
      onaction={() => signIn(seatProvider)}
    >
      {#if signInState?.step === "waiting"}
        {@const start = signInState.start}
        <div class="flex flex-col gap-2.5 pb-3 pl-8.5">
          {#if start.userCode}
            <div class="flex items-center gap-3 rounded-lg border border-border bg-(--solus-surface-secondary) py-2.5 pr-2.5 pl-4">
              <span class="min-w-0 flex-1 truncate font-mono text-[22px] leading-8 font-medium tracking-[0.12em] text-(--solus-text-primary) select-all">{start.userCode}</span>
              <Button variant="outline" size="sm" class="h-8 rounded-md px-3 text-[13px]" onclick={() => void copyText(start.userCode ?? "")}>Copy</Button>
              <Button size="sm" class="h-8 rounded-md px-3 text-[13px]" onclick={() => showWindow(seatProvider, start.verificationUrl)}>Show the window</Button>
            </div>
          {/if}
          {#if start.requiresCodeInput}
            <form class="flex gap-2" onsubmit={(event) => sendCode(event, seatProvider)}>
              <!-- The page's own field look (CodeStep's search): the shared form fill is white on this white page, with no edge at rest. -->
              <Input
                bind:value={codes[seatProvider]}
                disabled={signInState.codeSent}
                placeholder="Paste the code from {provider.label}"
                aria-label="{provider.label} sign-in code"
                class="h-8.5 flex-1 rounded-md border border-border bg-transparent px-3 font-mono text-[13px] text-(--solus-text-primary) placeholder:text-(--solus-text-tertiary) focus-visible:border-ring focus-visible:ring-0"
                autocomplete="off"
                spellcheck={false}
                {@attach focusField}
              />
              <Button type="submit" variant="outline" disabled={signInState.codeSent || !codes[seatProvider]?.trim()} class="h-8.5 rounded-md px-3 text-[13px]">Connect</Button>
            </form>
          {/if}
          <div class="flex items-center gap-3 text-[13px] leading-4.5">
            {#if !start.userCode}
              <button
                type="button"
                class="rounded-sm font-medium text-(--solus-text-secondary) underline decoration-1 underline-offset-2 hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring"
                onclick={() => showWindow(seatProvider, start.verificationUrl)}
              >Show the window</button>
            {/if}
            <span class="flex-1"></span>
            <button
              type="button"
              class="rounded-sm text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring"
              onclick={() => seats.cancelSignIn(seatProvider)}
            >Cancel</button>
          </div>
        </div>
      {/if}
    </AgentRow>
  {/each}
{/if}
