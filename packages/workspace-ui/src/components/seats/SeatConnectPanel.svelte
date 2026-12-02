<script lang="ts">
  /**
   * One provider seat on one host: its state, the relayed login while it waits
   * on the browser, and the pasted-credential fallback. The settings row and the
   * conversation card both mount this, so a member sees one flow everywhere.
   */
  import type { SeatProvider } from "@solus/contracts/seats";
  import { seatsStore } from "../../contexts/seats/seats.store.svelte";
  import { cloudAgentSeatsStore as cloudSeats, usesCloudAgentSeats } from "../../contexts/seats/cloud-agent-seats.store.svelte";
  import { ExternalLink as ExternalLinkIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import SignInSteps from "./SignInSteps.svelte";
  import AntigravitySignIn from "./AntigravitySignIn.svelte";
  import { SEAT_TOKEN_PLACEHOLDERS, seatAction, seatLabel, seatTokenHint } from "./lib/seat-copy";

  interface Props {
    serverId: string;
    provider: SeatProvider;
    /** The card focuses its field; a settings row does not steal focus. */
    autofocus?: boolean;
    /** A small connection action beside the composer. */
    compact?: boolean;
    /** `/login`: a connected seat also offers a new sign-in over it. */
    signInAgain?: boolean;
    /** The model picker's connect panel: its sign-in words on a dark button that
     *  says it opens a browser, and "Paste a token" beside it. */
    signInLabel?: string;
  }

  let { serverId, provider, autofocus = false, compact = false, signInAgain = false, signInLabel }: Props = $props();

  const label = $derived(seatLabel(provider));
  const cloud = $derived(usesCloudAgentSeats(serverId));
  const status = $derived(seatsStore.statusFor(serverId, provider));
  const verification = $derived(seatsStore.verificationFor(serverId, provider));
  const busy = $derived(seatsStore.isBusy(serverId, provider));
  const action = $derived(seatAction(status));

  let showToken = $state(false);
  let token = $state("");
  $effect(() => {
    if (cloud) return cloudSeats.watch();
  });

  async function submitToken(event: SubmitEvent) {
    event.preventDefault();
    if (!token.trim()) return;
    await seatsStore.connectToken(serverId, provider, token);
    token = "";
    showToken = false;
  }
</script>

<div class="flex flex-col gap-2">
  {#if cloud}
    {#if signInLabel}
      <Button class="self-start bg-foreground text-background hover:bg-foreground/85 pointer-coarse:min-h-11" onclick={() => cloudSeats.connect()}>
        <ExternalLinkIcon aria-hidden="true" />{signInLabel}
      </Button>
    {:else}
      <Button size="sm" variant={compact ? "ghost" : "outline"} class="pointer-coarse:min-h-11" onclick={() => cloudSeats.connect()}>
        {cloudSeats.connected(provider) ? "Manage cloud connection" : `Connect ${label}`}
      </Button>
    {/if}
  {:else if status?.state === "connecting" && verification}
    <SignInSteps
      {label}
      {verification}
      error={seatsStore.errorFor(serverId, provider)}
      onsubmit={(code) => seatsStore.submitCode(serverId, provider, code)}
      oncancel={() => void seatsStore.cancel(serverId, provider)}
      {autofocus}
    />
  {:else if provider === "antigravity" && (action !== "disconnect" || signInAgain)}
    <!-- Four ways in, two of which need a Google Cloud project: one form, not a button and a token field. -->
    <AntigravitySignIn
      {serverId}
      startLabel={action === "disconnect" ? "Sign in again" : action === "switch" ? "Switch account" : action === "reconnect" ? `Reconnect ${label}` : `Connect ${label}`}
      {autofocus}
    />
  {:else if action !== "disconnect" || signInAgain}
    <div class="flex flex-wrap items-center {signInLabel ? 'gap-3' : 'gap-2'}">
      {#if signInLabel}
        <!-- The relayed sign-in opens the provider's page in this device's browser. -->
        <Button class="bg-foreground text-background hover:bg-foreground/85 pointer-coarse:min-h-11" disabled={busy} onclick={() => void seatsStore.connect(serverId, provider)}>
          <ExternalLinkIcon aria-hidden="true" />{busy ? "Starting…" : action === "reconnect" ? `Reconnect ${label}` : signInLabel}
        </Button>
      {:else}
        <Button size="sm" variant={compact ? "ghost" : action === "switch" ? "outline" : "default"} class="pointer-coarse:min-h-11" disabled={busy} onclick={() => void seatsStore.connect(serverId, provider)}>
          {busy ? "Starting…" : action === "disconnect" ? "Sign in again" : action === "switch" ? "Switch account" : action === "reconnect" ? `Reconnect ${label}` : `Connect ${label}`}
        </Button>
      {/if}
      <button
        type="button"
        class="rounded-md text-(--solus-text-tertiary) hover:text-(--solus-text-secondary) focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11 {signInLabel ? '' : 'text-xs'}"
        aria-expanded={showToken}
        onclick={() => (showToken = !showToken)}
      >
        {showToken ? "Use browser sign-in" : signInLabel ? "Paste a token" : compact ? "More options" : "Paste a token instead"}
      </button>
    </div>
    {#if showToken}
      <form class="flex flex-col gap-2" onsubmit={submitToken}>
        <p class="text-xs text-pretty text-(--solus-text-tertiary)">{seatTokenHint(provider)}</p>
        <div class="flex items-center gap-2">
          <Input
            bind:value={token}
            class="h-8 min-w-0 flex-1 font-mono"
            placeholder={SEAT_TOKEN_PLACEHOLDERS[provider]}
            aria-label="{label} credential"
            dictation={false}
            disabled={busy}
            {autofocus}
          />
          <Button type="submit" size="default" class="pointer-coarse:min-h-11" disabled={!token.trim() || busy}>Save</Button>
        </div>
      </form>
    {/if}
  {/if}
</div>
