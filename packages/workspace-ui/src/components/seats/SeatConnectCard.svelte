<script lang="ts">
  import { X as XIcon } from "@lucide/svelte";
  import { seatsStore } from "../../contexts/seats/seats.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import AttentionCard from "../conversation/AttentionCard.svelte";
  import TranscriptCardAction from "../conversation/TranscriptCardAction.svelte";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { providerMark } from "../insights/lib/provider";
  import SignInSteps from "./SignInSteps.svelte";
  import { seatAction, seatLabel } from "./lib/seat-copy";
  import { signInCodeFlow, signInLead } from "@solus/client-core/sign-in-steps";

  const request = $derived(seatsStore.required);
  const status = $derived(request ? seatsStore.statusFor(request.serverId, request.provider) : undefined);
  const connected = $derived(status?.state === "connected");
  const resolved = $derived(connected && (!request?.requested || request.completed === true));
  const verification = $derived(request ? seatsStore.verificationFor(request.serverId, request.provider) : undefined);
  const action = $derived(seatAction(status));

  let cardEl = $state<HTMLDivElement | null>(null);

  function dismiss() {
    seatsStore.dismiss();
    requestInputFocus();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (!(event.target instanceof Node) || !cardEl?.contains(event.target)) return;
    event.preventDefault();
    dismiss();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if request}
  {@const label = seatLabel(request.provider)}
  {@const codeFlow = signInCodeFlow(request.provider, seatsStore.browserOnHost(request.serverId))}
  <div bind:this={cardEl}>
    {#if resolved}
      <AttentionCard
        title={request.requested ? `You're signed in to ${label}` : `${label} is connected`}
        type={request.requested ? "ready to go" : "send your message again"}
        resolved
        testId="seat-connect-card"
      >
        {#snippet icon()}<ProviderMark mark={providerMark(request.provider)} transparent />{/snippet}
        {#snippet actions()}
          <TranscriptCardAction onclick={dismiss}>Done</TranscriptCardAction>
        {/snippet}
      </AttentionCard>
    {:else}
      <div class="animate-msg-in-side py-1">
        <section
          class="overflow-hidden rounded-(--tx-card-radius) bg-(--solus-tx-card-bg) shadow-[shadow:var(--solus-tx-attention-shadow)]"
          aria-label="Sign in to {label}"
          data-testid="seat-connect-card"
        >
          <header class="flex items-center gap-3 px-3.5 pt-3.5 pb-3">
            <span class="inline-flex size-9 shrink-0 items-center justify-center rounded-[0.625rem] bg-card shadow-[shadow:var(--solus-tx-hairline)]">
              <ProviderMark mark={providerMark(request.provider)} size={18} transparent />
            </span>
            <div class="flex min-w-0 flex-1 flex-col">
              <h3 class="m-0 truncate text-transcript-card font-semibold text-(--solus-text-primary)">Sign in to {label}</h3>
              <p class="m-0 truncate text-transcript-meta text-(--muted-foreground)">
                {request.refused ? `${label} refused the login for this turn. Sign in again, then retry.` : request.requested ? `So Solus can work for you with your ${label} account` : `Connect your ${label} account to send this message`}
              </p>
            </div>
            <TranscriptCardAction kind="icon" label="Close" class="self-start" onclick={dismiss}>
              <XIcon size={13} />
            </TranscriptCardAction>
          </header>
          <div class="flex flex-col gap-2.5 px-3.5 pb-3">
            {#if !verification}
              <p class="m-0 text-pretty text-activity-label text-(--solus-text-primary)">{signInLead(label, codeFlow)}</p>
            {/if}
            <SignInSteps
              {label}
              {codeFlow}
              {verification}
              starting={seatsStore.isBusy(request.serverId, request.provider)}
              error={seatsStore.errorFor(request.serverId, request.provider)}
              startLabel={request.refused ? "Sign in again" : action === "switch" ? "Switch account" : request.provider === "codex" ? "Sign in with ChatGPT" : undefined}
              onstart={() => void seatsStore.connect(request.serverId, request.provider)}
              onsubmit={(code) => seatsStore.submitCode(request.serverId, request.provider, code)}
              oncancel={() => void seatsStore.cancel(request.serverId, request.provider)}
              ondismiss={dismiss}
              autofocus
            />
          </div>
        </section>
      </div>
    {/if}
  </div>
{/if}
