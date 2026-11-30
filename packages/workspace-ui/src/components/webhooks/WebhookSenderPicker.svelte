<script lang="ts">
  /** Who sends the requests (docs/webhooks.md): a known sender fills how Solus
   *  checks each request, so the person pastes only its secret. Another
   *  service shows every verification field. The replay key is under
   *  Advanced, filled from the sender's delivery ID. */
  import Icon from "@iconify/svelte";
  import { ChevronRight as ChevronRightIcon, ShieldAlert as ShieldAlertIcon, ShieldOff as ShieldOffIcon, Webhook as WebhookIcon } from "@lucide/svelte";
  import { ensureIconCollections } from "../../lib/iconify";
  import { webhookSenderLogo } from "./lib/webhook-sender-logos";
  import { Input } from "../ui/input";
  import { Textarea } from "../ui/textarea";
  import WebhookVerificationFields from "./WebhookVerificationFields.svelte";
  import { needsSecret, UNVERIFIED_WARNING, type WebhookDraft } from "./lib/webhook-draft";
  import { verificationForSender, WEBHOOK_SENDERS, webhookSender, type WebhookSenderId } from "./lib/webhook-senders";

  let {
    draft = $bindable(),
    sender = $bindable(),
    hasStoredSecret = false,
    disabled = false,
  }: {
    draft: WebhookDraft;
    /** Null until the person chooses one. */
    sender: WebhookSenderId | null;
    /** A saved webhook with this scheme: an empty secret keeps its secret. */
    hasStoredSecret?: boolean;
    disabled?: boolean;
  } = $props();

  ensureIconCollections();
  const chosen = $derived(sender ? webhookSender(sender) : null);
  let isAdvancedOpen = $state(false);

  function choose(id: WebhookSenderId) {
    const previous = chosen;
    const next = webhookSender(id);
    sender = id;
    draft.verification = verificationForSender(next, draft.verification);
    // The replay key follows the sender, unless the person typed their own.
    if (!draft.replayKey || draft.replayKey === previous?.replayKey) draft.replayKey = next.replayKey;
  }
</script>

<div class="flex flex-col gap-5">
  <div role="radiogroup" aria-label="Sender" class="grid grid-cols-2 gap-2 @min-[40rem]/pane:grid-cols-3">
    {#each WEBHOOK_SENDERS as option (option.id)}
      {@const logo = webhookSenderLogo(option.id)}
      <button
        type="button"
        role="radio"
        aria-checked={sender === option.id}
        {disabled}
        onclick={() => choose(option.id)}
        class="flex min-w-0 cursor-pointer items-center gap-3 overflow-hidden rounded-lg border px-3 py-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11 {sender === option.id
          ? 'border-primary bg-primary/5'
          : 'border-border/60 hover:bg-[var(--wash-1)]'}"
      >
        <span class="flex size-8 shrink-0 items-center justify-center rounded-md border border-border/50 bg-background" aria-hidden="true">
          {#if logo}
            <Icon icon={logo.icon} width={18} height={18} style={logo.color ? `color:${logo.color}` : undefined} />
          {:else if option.id === "none"}
            <ShieldOffIcon size={16} class="text-muted-foreground" />
          {:else}
            <WebhookIcon size={16} class="text-muted-foreground" />
          {/if}
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="truncate text-sm font-medium text-foreground">{option.label}</span>
          <span class="truncate text-xs text-muted-foreground">{option.hint}</span>
        </span>
      </button>
    {/each}
  </div>

  {#if chosen?.id === "custom"}
    <WebhookVerificationFields bind:verification={draft.verification} {hasStoredSecret} {disabled} />
  {:else if chosen?.id === "none"}
    <p class="flex items-start gap-1.5 text-sm text-destructive">
      <ShieldAlertIcon size={14} class="mt-0.5 shrink-0" />{UNVERIFIED_WARNING}
    </p>
    <label class="flex flex-col gap-1.5">
      <span class="text-sm font-medium text-foreground">Why it cannot be verified</span>
      <span class="text-xs text-muted-foreground">Name the sender, and say why it cannot sign its requests or send a header.</span>
      <Textarea bind:value={draft.verification.reason} {disabled} rows={2} aria-label="Reason for no verification" />
    </label>
  {:else if chosen && needsSecret(draft.verification.scheme)}
    <label class="flex flex-col gap-1.5">
      <span class="text-sm font-medium text-foreground">{chosen.id === "gitlab" ? "Secret token" : "Signing secret"}</span>
      {#if chosen.secretHelp}<span class="text-xs text-muted-foreground">{chosen.secretHelp}</span>{/if}
      <Input
        bind:value={draft.verification.secret}
        type="password"
        autocomplete="off"
        {disabled}
        placeholder={hasStoredSecret ? "Saved. Type a new one to replace it." : ""}
        class="h-8 max-w-md"
        aria-label="Secret"
      />
    </label>
  {/if}

  {#if chosen}
    <div class="flex flex-col gap-3">
      <button
        type="button"
        aria-expanded={isAdvancedOpen}
        onclick={() => (isAdvancedOpen = !isAdvancedOpen)}
        class="flex cursor-pointer items-center gap-1 self-start rounded text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
      >
        <ChevronRightIcon size={14} class="transition-transform {isAdvancedOpen ? 'rotate-90' : ''}" /> Advanced
      </button>
      {#if isAdvancedOpen}
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium text-foreground">Replay key</span>
          <span class="text-xs text-muted-foreground">A second request with the same key starts nothing. {chosen.replayKey ? "Solus fills the sender's delivery ID." : `For example ${"{{headers.x-delivery-id}}"}.`}</span>
          <Input bind:value={draft.replayKey} {disabled} class="h-8 max-w-md font-mono text-xs" aria-label="Replay key" />
        </label>
      {/if}
    </div>
  {/if}
</div>
