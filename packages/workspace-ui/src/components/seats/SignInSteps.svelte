<script lang="ts">
  import { localApi } from "@solus/client-core/local-api";
  import type { SeatConnectStartResult } from "@solus/contracts/seats";
  import { ExternalLink as ExternalLinkIcon, LoaderCircle as SpinnerIcon } from "@lucide/svelte";
  import CopyButton from "../ui/CopyButton.svelte";
  import DeviceCode from "../device-code/DeviceCode.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { signInCodeFlowOf, signInSteps, type SignInCodeFlow } from "@solus/client-core/sign-in-steps";
  import StepRail from "../steps/StepRail.svelte";

  interface Props {
    label: string;
    codeFlow?: SignInCodeFlow;
    verification?: SeatConnectStartResult;
    browserOpened?: boolean;
    starting?: boolean;
    error?: string;
    onstart?: () => void;
    startLabel?: string;
    onsubmit: (code: string) => Promise<void>;
    oncancel: () => void;
    ondismiss?: () => void;
    autofocus?: boolean;
  }

  let {
    label,
    codeFlow = "paste",
    verification,
    browserOpened = true,
    starting = false,
    error,
    onstart,
    startLabel,
    onsubmit,
    oncancel,
    ondismiss,
    autofocus = false,
  }: Props = $props();

  const flow = $derived<SignInCodeFlow>(verification ? signInCodeFlowOf(verification) : codeFlow);
  let code = $state("");
  let submitting = $state(false);
  let sentTo = $state.raw<SeatConnectStartResult | null>(null);
  const sent = $derived(!!verification && sentTo === verification);
  let openedFor = $state.raw<SeatConnectStartResult | null>(null);
  const pageOpen = $derived(!!verification && (browserOpened || openedFor === verification));
  const steps = $derived(signInSteps(label, flow, !pageOpen ? "start" : submitting || sent ? "checking" : "code"));

  function openPage() {
    if (!verification) return;
    openedFor = verification;
    void localApi.openExternal(verification.verificationUrl);
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!verification || !code.trim() || submitting) return;
    submitting = true;
    try {
      await onsubmit(code.trim());
      sentTo = verification;
      code = "";
    } catch {
    } finally {
      submitting = false;
    }
  }
</script>

<div class="flex flex-col gap-2.5 text-activity-label">
  <StepRail {steps}>
    {#snippet detail(step)}
      {#if step.state === "current" && verification && flow === "enter" && verification.userCode}
        <div class="mt-2"><DeviceCode code={verification.userCode} /></div>
      {:else if step.state === "current" && verification && flow !== "enter" && flow !== "browser" && !sent}
        <form class="mt-2 flex items-center gap-2" onsubmit={submit}>
          <Input
            bind:value={code}
            class="h-8 min-w-0 flex-1 bg-(--solus-tx-card-bg)"
            placeholder={flow === "paste-address" ? "http://127.0.0.1:…" : "Paste your code here"}
            autocomplete={flow === "paste-address" ? "off" : "one-time-code"}
            aria-label="{label} sign-in code"
            dictation={false}
            disabled={submitting}
            {autofocus}
          />
          <Button
            type="submit"
            class="pointer-coarse:min-h-11"
            size="default"
            variant={code.trim() ? "default" : "secondary"}
            disabled={!code.trim() || submitting}
          >
            {#if submitting}<SpinnerIcon class="animate-spin" />Checking{:else}Continue{/if}
          </Button>
        </form>
      {/if}
      {#if step.state === "current" && verification && (sent || flow === "enter" || flow === "browser")}
        <span class="mt-2 flex items-center gap-2 text-xs text-(--muted-foreground)" role="status">
          <SpinnerIcon size={12} class="shrink-0 animate-spin" />
          {sent ? "Finishing your sign-in…" : flow === "browser" ? "Waiting for you to approve in your browser…" : `Waiting for ${label}…`}
        </span>
      {/if}
    {/snippet}
  </StepRail>

  {#if error}
    <div class="flex flex-col gap-0.5 text-pretty text-xs leading-normal" role="alert">
      <p class="m-0 text-destructive">{error}</p>
      <p class="m-0 text-(--muted-foreground)">A code works once and expires after a few minutes. Start again to get a fresh one.</p>
    </div>
  {/if}

  {#if verification && flow !== "browser"}
    <p class="m-0 flex items-center gap-1 text-pretty text-xs text-(--muted-foreground)">
      On a different computer or phone? Copy the sign-in link and open it there.
      <CopyButton text={verification.verificationUrl} title="Copy the sign-in link" iconOnly />
    </p>
  {/if}

  <div class="flex items-center gap-2">
    {#if verification && !pageOpen}
      <Button size="sm" class="pointer-coarse:min-h-11" onclick={openPage}>
        Open {label}
        <ExternalLinkIcon data-icon="inline-end" />
      </Button>
      <span class="flex-1"></span>
      <Button size="sm" variant="ghost" class="-mr-2.5 text-muted-foreground pointer-coarse:min-h-11" onclick={oncancel}>Cancel</Button>
    {:else if verification}
      <Button size="sm" variant="ghost" class="-ml-2.5 text-muted-foreground pointer-coarse:min-h-11" onclick={openPage}>
        Open {label} again
        <ExternalLinkIcon data-icon="inline-end" />
      </Button>
      <span class="flex-1"></span>
      <Button size="sm" variant="ghost" class="-mr-2.5 text-muted-foreground pointer-coarse:min-h-11" onclick={oncancel}>Cancel</Button>
    {:else if onstart}
      <Button size="sm" class="pointer-coarse:min-h-11" disabled={starting} onclick={onstart}>
        {starting ? "Opening…" : (startLabel ?? `Open ${label}`)}
        {#if !starting}<ExternalLinkIcon data-icon="inline-end" />{/if}
      </Button>
      <span class="flex-1"></span>
      {#if ondismiss}
        <Button size="sm" variant="ghost" class="-mr-2.5 text-muted-foreground pointer-coarse:min-h-11" onclick={ondismiss}>Not now</Button>
      {/if}
    {/if}
  </div>
</div>
