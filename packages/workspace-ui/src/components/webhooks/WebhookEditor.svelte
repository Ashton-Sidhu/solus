<script lang="ts">
  /** The webhook editor (docs/plans/webhooks.md §3, docs/webhooks.md), in the
   *  order a person sets a webhook up: its name, who sends the requests (which
   *  sets how Solus checks them), and what each request starts. The parent owns
   *  the draft and the save. */
  import { untrack } from "svelte";
  import { Plus as PlusIcon } from "@lucide/svelte";
  import { WEBHOOK_MAX_ACTIONS, type WebhookVerificationScheme } from "@solus/contracts/webhooks";
  import { getWorkspaceContext } from "../../contexts";
  import { appsStore } from "../../contexts/apps/apps.store.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import WebhookSenderPicker from "./WebhookSenderPicker.svelte";
  import WebhookActionFields from "./WebhookActionFields.svelte";
  import WebhookProjectSelect from "./WebhookProjectSelect.svelte";
  import { TimelineStep } from "../ui/timeline";
  import { completedEditorSteps, emptyActionDraft, type WebhookDraft } from "./lib/webhook-draft";
  import { senderOf, type WebhookSenderId } from "./lib/webhook-senders";

  let {
    draft = $bindable(),
    serverId,
    storedScheme = null,
    isNew = false,
    disabled = false,
  }: {
    draft: WebhookDraft;
    serverId: string;
    /** The saved scheme; null for a new webhook. */
    storedScheme?: WebhookVerificationScheme | null;
    isNew?: boolean;
    disabled?: boolean;
  } = $props();

  const session = getWorkspaceContext();
  $effect(() => {
    const hostId = serverId;
    return untrack(() => session.automationsStore.watchHost(hostId));
  });
  const automations = $derived(session.automationsStore.itemsForHost(serverId));
  // The apps of the webhook's host, for `call_app`.
  $effect(() => untrack(() => appsStore.watch()));
  const apps = $derived(appsStore.rowsForHost(serverId).map((row) => row.app));

  // A new webhook starts with no sender; a saved one shows the sender its checks match.
  let sender = $state<WebhookSenderId | null>(untrack(() => (isNew ? null : senderOf(draft.verification))));

  const completed = $derived(completedEditorSteps(draft, storedScheme));
  /** Every step stays open to edit; a complete one shows a check in place of its number. */
  const entry = (number: number, isComplete: boolean) => ({ number, status: "open" as const, marker: isComplete ? ("check" as const) : ("number" as const) });

  /** A new webhook opens on its name. */
  function focusOnNew(element: HTMLInputElement) {
    if (isNew) element.focus({ preventScroll: true });
  }
</script>

<ol class="m-0 list-none p-0" aria-label="Webhook steps">
  <TimelineStep
    entry={entry(1, completed.name)}
    copy={{ title: "Name", detail: "How this webhook shows in the list. A project puts it in that project's panel.", editLabel: "Edit" }}
    isFirst={false}
    isLast={false}
  >
    {#snippet body()}
    <div class="grid gap-4 pt-1 @min-[40rem]/pane:grid-cols-2">
      <label class="flex min-w-0 flex-col gap-1.5">
        <span class="text-sm font-medium text-foreground">Name</span>
        <Input bind:value={draft.name} {disabled} placeholder="GitHub pull requests" class="h-8" aria-label="Webhook name" {@attach focusOnNew} />
      </label>
      <div class="flex min-w-0 flex-col gap-1.5">
        <span class="text-sm font-medium text-foreground">Project <span class="font-normal text-muted-foreground">(optional)</span></span>
        <WebhookProjectSelect {serverId} bind:value={draft.project} emptyLabel="No project" ariaLabel="Project" {disabled} />
      </div>
    </div>
    {/snippet}
  </TimelineStep>

  <TimelineStep
    entry={entry(2, completed.sender)}
    copy={{ title: "Sender", detail: "Who sends the requests. Solus checks each one with the sender's secret, so only the sender can start work.", editLabel: "Edit" }}
    isFirst={false}
    isLast={false}
  >
    {#snippet body()}
    <div class="pt-1">
      <WebhookSenderPicker
        bind:draft
        bind:sender
        hasStoredSecret={storedScheme !== null && storedScheme === draft.verification.scheme}
        {disabled}
      />
    </div>
    {/snippet}
  </TimelineStep>

  <TimelineStep
    entry={entry(3, completed.actions)}
    copy={{ title: "Actions", detail: "What Solus does with each request. Each action can run only when the request matches its conditions.", editLabel: "Edit" }}
    isFirst={false}
    isLast={true}
  >
    {#snippet body()}
    <div class="flex flex-col gap-3 pt-1">
      {#each draft.actions as action, index (action.id)}
        <WebhookActionFields
          bind:action={draft.actions[index]}
          {index}
          {serverId}
          {automations}
          {apps}
          {disabled}
          showEnabled={!isNew}
          onRemove={draft.actions.length > 1 ? () => draft.actions.splice(index, 1) : undefined}
        />
      {/each}
      {#if draft.actions.length < WEBHOOK_MAX_ACTIONS}
        <Button size="sm" variant="ghost" class="self-start text-muted-foreground pointer-coarse:min-h-11" {disabled} onclick={() => draft.actions.push(emptyActionDraft(crypto.randomUUID()))}>
          <PlusIcon size={14} /> Add another action
        </Button>
      {/if}
    </div>
    {/snippet}
  </TimelineStep>
</ol>
