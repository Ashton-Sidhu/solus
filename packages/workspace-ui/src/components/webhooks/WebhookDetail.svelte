<script lang="ts">
  /** One webhook (docs/plans/webhooks.md §3.3, §4): its addresses with their URLs, Rotate,
   *  Pause and Resume, Delete, the editor, the deliveries, and the dry run. With
   *  a `new` target it is the editor for a new webhook. */
  import { untrack } from "svelte";
  import {
    ArrowLeft as ArrowLeftIcon,
    RefreshCw as RotateIcon,
    ShieldAlert as ShieldAlertIcon,
  } from "@lucide/svelte";
  import { webhooksStore } from "../../contexts/webhooks/webhooks.store.svelte";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import WebhookEditor from "./WebhookEditor.svelte";
  import WebhookDeliveries from "./WebhookDeliveries.svelte";
  import WebhookDryRun from "./WebhookDryRun.svelte";
  import WebhookAddresses from "./WebhookAddresses.svelte";
  import type { HostAddressSource } from "@solus/contracts/host-addresses";
  import { hostLabelFor, rowReachabilityText } from "./lib/webhook-host";
  import { reachLabel, withAddress } from "./lib/webhook-reachability";
  import { webhookState, webhookStateLabel, type WebhookOpenTarget } from "./lib/webhooks-view";
  import {
    createInputFromDraft,
    draftFromWebhook,
    newWebhookDraft,
    UNVERIFIED_WARNING,
    updateInputFromDraft,
    type WebhookDraft,
  } from "./lib/webhook-draft";

  let {
    target,
    defaultServerId,
    onClose,
    onOpen,
  }: {
    target: WebhookOpenTarget;
    /** The host filter of the page: a new webhook goes there unless the user picks another. */
    defaultServerId: string | null;
    onClose: () => void;
    onOpen: (target: WebhookOpenTarget) => void;
  } = $props();

  const connectedHosts = $derived(webhooksStore.hosts.filter((host) => host.connected));
  let chosenServerId = $state<string | null>(null);
  const serverId = $derived(
    target.kind === "webhook" ? target.serverId : (chosenServerId ?? target.serverId ?? defaultServerId ?? connectedHosts[0]?.serverId ?? null),
  );
  const row = $derived(target.kind === "webhook" ? webhooksStore.get(target.serverId, target.webhookId) : undefined);
  const webhook = $derived(row?.webhook);
  const urls = $derived(target.kind === "webhook" ? webhooksStore.urlsFor(target.serverId, target.webhookId) : null);
  const isOwner = $derived(target.kind === "new" || (target.kind === "webhook" && webhooksStore.isOwner(target.serverId, target.webhookId)));
  const status = $derived(webhook ? webhookState(webhook) : null);
  const reachability = $derived(row ? rowReachabilityText(row) : null);

  let draft = $state<WebhookDraft | null>(null);
  let readState = $state<"reading" | "read" | "missing" | "failed">("reading");
  let saveError = $state("");
  let isBusy = $state(false);

  $effect(() => {
    const current = target;
    untrack(() => {
      if (current.kind === "new") {
        draft = newWebhookDraft(null, crypto.randomUUID());
        readState = "read";
        return;
      }
      const known = webhooksStore.get(current.serverId, current.webhookId);
      if (known) draft = draftFromWebhook(known.webhook);
      webhooksStore
        .read(current.serverId, current.webhookId)
        .then(() => {
          const fresh = webhooksStore.get(current.serverId, current.webhookId);
          readState = fresh ? "read" : "missing";
          if (fresh && !draft) draft = draftFromWebhook(fresh.webhook);
        })
        .catch(() => (readState = known ? "read" : "failed"));
    });
  });

  async function run(action: () => Promise<void>, failure: string) {
    if (isBusy) return;
    isBusy = true;
    try {
      await action();
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : failure);
    } finally {
      isBusy = false;
    }
  }

  async function save() {
    if (!draft || !serverId) return;
    saveError = "";
    if (target.kind === "new") {
      const input = createInputFromDraft(draft);
      if (!input.ok) {
        saveError = input.error;
        return;
      }
      const hostId = serverId;
      await run(async () => {
        const created = await webhooksStore.create(hostId, input.value);
        toasts.success("Webhook saved. Copy its URL and give it to the sender.");
        onOpen({ kind: "webhook", serverId: hostId, webhookId: created.id });
      }, "Could not save the webhook.");
      return;
    }
    if (!webhook) return;
    const patch = updateInputFromDraft(draft, webhook.verification.scheme);
    if (!patch.ok) {
      saveError = patch.error;
      return;
    }
    const { webhookId } = target;
    const hostId = target.serverId;
    await run(async () => {
      await webhooksStore.update(hostId, webhookId, patch.value);
      if (draft) draft.verification.secret = "";
      toasts.success("Webhook saved.");
    }, "Could not save the webhook.");
  }

  function setEnabled(enabled: boolean) {
    if (target.kind !== "webhook") return;
    const { serverId: hostId, webhookId } = target;
    void run(() => webhooksStore.update(hostId, webhookId, { enabled }), enabled ? "Could not resume the webhook." : "Could not pause the webhook.");
  }

  function copyUrl(url: string) {
    if (target.kind !== "webhook") return;
    const { serverId: hostId, webhookId } = target;
    void run(async () => {
      await webhooksStore.copyUrl(hostId, webhookId, url);
      toasts.success("Copied the URL.");
    }, "Could not copy the URL.");
  }

  function setAddress(source: HostAddressSource, taken: boolean) {
    if (target.kind !== "webhook" || !webhook) return;
    const { serverId: hostId, webhookId } = target;
    const addresses = withAddress(webhook, source, taken);
    void run(() => webhooksStore.update(hostId, webhookId, { addresses }), taken ? "Could not add the address." : "Could not remove the address.");
  }

  function rotate() {
    if (target.kind !== "webhook") return;
    if (!confirm("Rotate the URL? The old URL stops working at once. Give the new URL to the sender.")) return;
    const { serverId: hostId, webhookId } = target;
    void run(() => webhooksStore.rotate(hostId, webhookId), "Could not rotate the URL.");
  }

  function remove() {
    if (target.kind !== "webhook" || !webhook) return;
    if (!confirm(`Delete the webhook "${webhook.name}"? Its URL stops working, and its deliveries are deleted.`)) return;
    const { serverId: hostId, webhookId } = target;
    void run(async () => {
      await webhooksStore.remove(hostId, webhookId);
      onClose();
    }, "Could not delete the webhook.");
  }
</script>

<div class="flex max-w-3xl flex-col gap-8">
  <div class="flex flex-col gap-2">
    <Button size="sm" variant="ghost" class="-ml-2.5 self-start text-muted-foreground pointer-coarse:min-h-11" onclick={onClose}><ArrowLeftIcon size={14} /> Webhooks</Button>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 class="text-xl font-medium">{target.kind === "new" ? "New webhook" : (webhook?.name ?? "Webhook")}</h2>
      {#if status}<span class="text-sm text-muted-foreground">{webhookStateLabel(status)}</span>{/if}
      {#if target.kind === "new" && connectedHosts.length > 1 && serverId}
        <span class="flex items-center gap-1.5 text-sm text-muted-foreground">
          on
          <SettingsSelect
            compact
            ariaLabel="Host"
            options={connectedHosts.map((host) => ({ value: host.serverId, label: host.label }))}
            value={serverId}
            onSelect={(next) => (chosenServerId = next)}
          />
        </span>
      {:else if serverId}
        <span class="text-sm text-muted-foreground">on {hostLabelFor(serverId)}</span>
      {/if}
    </div>
    {#if target.kind === "new"}
      <p class="text-sm text-muted-foreground">Other services send requests to its URLs, and Solus starts the work you set here. You get the URLs when you create it.</p>
    {/if}
  </div>

  {#if target.kind === "webhook" && !webhook}
    <p class="text-sm text-muted-foreground">
      {readState === "reading" ? "Loading the webhook…" : readState === "missing" ? "This webhook does not exist." : `${hostLabelFor(target.serverId)} is not connected. The webhook is not shown.`}
    </p>
  {:else}
    {#if webhook?.verification.scheme === "none"}
      <p class="flex items-start gap-1.5 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">
        <ShieldAlertIcon size={14} class="mt-0.5 shrink-0" />
        <span>{UNVERIFIED_WARNING} Reason: {webhook.verification.reason}</span>
      </p>
    {/if}

    {#if webhook && target.kind === "webhook"}
      <section class="flex flex-col gap-3 rounded-xl border border-border/50 p-4">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="text-base font-medium">Addresses</h3>
          <span class="text-sm text-muted-foreground">{reachLabel(webhook.reach)}</span>
          {#if webhook.urlChanged}
            <span class="rounded-full border border-(--warning) px-2 text-xs text-(--warning)">The URL you copied changed</span>
          {/if}
        </div>
        <WebhookAddresses
          {webhook}
          {urls}
          {isOwner}
          disabled={isBusy}
          onAdd={(source) => setAddress(source, true)}
          onRemove={(source) => setAddress(source, false)}
          onCopy={copyUrl}
        />
        {#if reachability}<p class="text-sm text-muted-foreground">{reachability}</p>{/if}
        {#if isOwner}
          <Button size="sm" variant="outline" class="self-start pointer-coarse:min-h-11" disabled={isBusy} onclick={rotate}><RotateIcon size={14} /> Rotate the token</Button>
        {/if}
      </section>

      <section class="flex flex-wrap items-center gap-2">
        {#if webhook.pausedByAdmin}
          <p class="text-sm text-muted-foreground">Paused by organization admin. Only an admin can resume it.</p>
        {:else if isOwner}
          <Button size="sm" variant="outline" class="pointer-coarse:min-h-11" disabled={isBusy} onclick={() => setEnabled(!webhook.enabled)}>
            {webhook.enabled ? "Pause" : "Resume"}
          </Button>
        {/if}
        {#if isOwner}
          <Button size="sm" variant="destructive" class="pointer-coarse:min-h-11" disabled={isBusy} onclick={remove}>Delete</Button>
        {/if}
      </section>
    {/if}

    {#if target.kind === "new" && !serverId}
      <p class="text-sm text-muted-foreground">No host is connected. Connect a host to make a webhook on it.</p>
    {/if}

    {#if draft && serverId}
      <section class="flex flex-col gap-6">
        {#if target.kind === "webhook"}
          <h3 class="text-base font-medium">Settings</h3>
          {#if !isOwner}<p class="text-sm text-muted-foreground">Only the owner can change this webhook.</p>{/if}
        {/if}
        <WebhookEditor
          bind:draft
          {serverId}
          storedScheme={webhook?.verification.scheme ?? null}
          isNew={target.kind === "new"}
          disabled={!isOwner || isBusy}
        />
      </section>

      {#if isOwner}
        <div class="pl-10">
          <WebhookDryRun {serverId} webhookId={webhook?.id ?? null} actions={draft.actions} />
        </div>
        <div class="flex flex-col gap-2 border-t border-border/50 pt-6">
          {#if saveError}<p role="alert" class="text-sm text-destructive">{saveError}</p>{/if}
          <div class="flex items-center gap-2">
            <Button size="sm" class="pointer-coarse:min-h-11" disabled={isBusy} onclick={() => void save()}>
              {target.kind === "new" ? "Create webhook" : "Save changes"}
            </Button>
            {#if target.kind === "new"}
              <Button size="sm" variant="ghost" class="text-muted-foreground pointer-coarse:min-h-11" disabled={isBusy} onclick={onClose}>Cancel</Button>
            {/if}
          </div>
        </div>
      {/if}

      {#if webhook && target.kind === "webhook"}
        <WebhookDeliveries serverId={target.serverId} {webhook} canReplay={isOwner && !webhook.pausedByAdmin && webhook.enabled} />
      {/if}
    {/if}
  {/if}
</div>
