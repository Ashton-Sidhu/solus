<script lang="ts">
  import { AppWindow as AppIcon, ArrowUpRight as ArrowUpRightIcon, Eye as ShowIcon, Globe as GlobeIcon, EyeOff as HideIcon, KeyRound as VaultIcon, LockKeyhole as LockIcon, SquareTerminal as TerminalIcon } from "@lucide/svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { webLinkIcon } from "@solus/client-core/web-link-icon";
  import type { QuestionRequest } from "@solus/contracts/types";
  import { onMount, tick, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { getWorkspaceContext } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { getOwnerWindow } from "../../lib/owner-window";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { Checkbox } from "../ui/checkbox";
  import { Switch } from "../ui/switch";
  import * as Select from "../ui/select";
  import InterruptCard from "./InterruptCard.svelte";
  import { canSubmitSecrets, SECRET_PLACEHOLDER, secretAnswer, secretPrivacyNote, secretRequestLink, secretRequestPrompts, type SecretAnswerValue, type SecretField } from "@solus/contracts/secret-request";
  import { vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { ALWAYS_ALLOW_AGENTS_HINT, applySuggestedItems, chosenFieldName, defaultSaveAs, saveNameProblem } from "@solus/client-core/secret-vault";

  interface Props {
    tabId: string;
    request: QuestionRequest;
    answer?: (questionId: string, values: (SecretAnswerValue | null)[]) => Promise<boolean>;
  }
  let { tabId, request, answer }: Props = $props();
  const ownerDocument = getOwnerWindow().document;

  const session = getWorkspaceContext();
  const sess = $derived(session.sessionFor(tabId));
  const canDrive = $derived(canDriveSession(runHost(sess?.run), sess?.id, "drive.approve"));
  const prompts = $derived(secretRequestPrompts(request));
  const isGroup = $derived(prompts.length > 1);
  const serverId = $derived(runHost(sess?.run));
  const vaultItems = $derived(serverId ? vaultStore.items(serverId) : []);
  const TYPED = "typed";

  let fields = $state<SecretField[]>(untrack(() => prompts.map(() => ({ value: "", isDeclined: false }))));
  let revealed = $state<boolean[]>(untrack(() => prompts.map(() => false)));
  const failedFavicons = new SvelteSet<string>();
  let isSending = $state(false);
  let responded = $state(false);
  const closed = $derived(responded || !!request.expired);
  const isReady = $derived(canSubmitSecrets(fields) && fields.every((field) => !field.saveAs || field.item || field.isDeclined || !saveNameProblem(vaultItems, field.saveAs.name)));

  onMount(() => {
    const id = untrack(() => serverId);
    if (!id || !untrack(() => prompts.some((prompt) => prompt.vault))) return;
    void vaultStore.load(id).then(() => applySuggestedItems(fields, untrack(() => prompts), vaultStore.items(id)));
  });

  function chooseItem(field: SecretField, choice: string) {
    if (choice === TYPED) {
      field.item = undefined;
      return;
    }
    field.item = { id: choice };
    field.value = "";
    field.saveAs = undefined;
  }

  function toggleSave(field: SecretField, prompt: (typeof prompts)[number], checked: boolean) {
    field.saveAs = checked ? defaultSaveAs(prompt) : undefined;
  }

  async function send(values: (SecretAnswerValue | null)[]) {
    if (isSending || closed) return;
    isSending = true;
    try {
      const ctx = session.ctxFor(tabId);
      const accepted = answer
        ? await answer(request.questionId, values)
        : await session.apiFor(tabId).secretRequestAnswer(ctx.session.sessionId, request.questionId, values);
      if (!accepted) {
        toasts.error("This request is no longer open");
        return;
      }
      responded = true;
      requestInputFocus();
    } catch (error) {
      toasts.error("Could not send the answer", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      for (const field of fields) field.value = "";
      revealed.fill(false);
      isSending = false;
    }
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (isReady) void send(secretAnswer(fields));
  }

  function toggleDeclined(field: SecretField, index: number) {
    field.isDeclined = !field.isDeclined;
    field.value = "";
    revealed[index] = false;
  }

  async function toggleRevealed(index: number, inputId: string) {
    const input = ownerDocument.getElementById(inputId);
    if (!(input instanceof HTMLInputElement)) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    revealed[index] = !revealed[index];
    await tick();
    input.focus();
    input.setSelectionRange(start, end);
  }
</script>

<InterruptCard
  type="question"
  title={isGroup ? `${prompts.length} secrets requested` : "Secret requested"}
  testId="secret-request-card"
>
  {#if request.expired}
    <p class="m-0 text-transcript-meta text-(--muted-foreground)">This request is closed.</p>
  {:else}
    <form id="secret-request-{request.questionId}" class="flex flex-col gap-2.5" autocomplete="off" onsubmit={submit}>
      {#each prompts as prompt, index (index)}
        {@const field = fields[index]}
        {@const inputId = `secret-request-${request.questionId}-${index}`}
        {@const link = secretRequestLink(prompt)}
        {#if index > 0}
          <div class="h-px bg-(--border) opacity-60"></div>
        {/if}
        <div class="flex min-w-0 flex-col gap-2">
          <div class="flex min-w-0 flex-col gap-0.5">
            <label for={inputId} class="text-[0.9375rem] leading-normal font-medium text-(--solus-text-primary)">{prompt.name}</label>
            <p class="m-0 text-sm leading-[1.3125rem] text-(--solus-text-secondary) wrap-anywhere">{prompt.reason}</p>
            {#if link}
              {@const icon = webLinkIcon(link.href)}
              <a
                href={link.href}
                title={link.href}
                class="group mt-1.5 inline-flex h-6 w-fit max-w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md bg-[color-mix(in_oklch,var(--foreground)_4%,transparent)] px-2 text-transcript-meta font-medium text-(--foreground) shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--foreground)_10%,transparent)] outline-none hover:bg-[color-mix(in_oklch,var(--foreground)_7%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--solus-tx-focus-ring)"
                onclick={(event) => {
                  event.preventDefault();
                  void localApi.openExternal(link.href);
                }}
              >
                {#if icon?.kind === "favicon" && !failedFavicons.has(icon.url)}
                  <img
                    class="size-3.5 shrink-0 rounded-[3px] object-contain"
                    src={icon.url}
                    alt=""
                    width="14"
                    height="14"
                    referrerpolicy="no-referrer"
                    onerror={() => failedFavicons.add(icon.url)}
                  />
                {:else}
                  <GlobeIcon size={14} class="shrink-0 text-(--muted-foreground)" />
                {/if}
                <span class="truncate">{link.host}</span>
                <ArrowUpRightIcon size={14} class="shrink-0 text-(--muted-foreground) group-hover:text-(--foreground)" />
              </a>
            {/if}
          </div>
          {#if field.isDeclined}
            <div class="flex min-w-0 items-center justify-between gap-2">
              <p class="m-0 text-transcript-meta text-(--muted-foreground)">Declined. The agent does not get this secret.</p>
              <button
                type="button"
                class="interrupt-link"
                disabled={closed || isSending || !canDrive}
                aria-label="Undo decline of {prompt.name}"
                onclick={() => toggleDeclined(field, index)}
              >
                Undo
              </button>
            </div>
          {:else}
            {#if prompt.app}
              <p class="m-0 flex min-w-0 items-center gap-1.5 text-transcript-meta text-(--muted-foreground)">
                <AppIcon size={14} class="shrink-0" />
                <span class="truncate">For {prompt.app.appName}: <code class="font-mono">{prompt.app.secret}</code></span>
              </p>
            {/if}
            {@const chosen = field.item ? vaultItems.find((item) => item.id === field.item?.id) : undefined}
            {#if prompt.vault && vaultItems.length > 0}
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <Select.Root
                  type="single"
                  value={field.item?.id ?? TYPED}
                  disabled={closed || isSending || !canDrive}
                  onValueChange={(next) => chooseItem(field, next)}
                >
                  <Select.Trigger size="sm" aria-label="Where the value of {prompt.name} comes from" class="h-8 max-w-full min-w-0 gap-1.5 overflow-hidden text-transcript-meta">
                    <VaultIcon size={14} class="shrink-0 text-(--muted-foreground)" />
                    <span class="truncate">{chosen ? chosen.name : "Type a value"}</span>
                  </Select.Trigger>
                  <Select.Content align="start" class="max-h-64 w-[min(20rem,calc(100vw-2rem))]">
                    <Select.Item value={TYPED} label="Type a value" />
                    {#each vaultItems as item (item.id)}
                      <Select.Item value={item.id} label={item.kind === "linked" ? `${item.name} (1Password)` : item.name} />
                    {/each}
                  </Select.Content>
                </Select.Root>
                {#if chosen && chosen.fieldNames.length > 1}
                  <Select.Root
                    type="single"
                    value={chosenFieldName(chosen, field.item?.field) ?? ""}
                    disabled={closed || isSending || !canDrive}
                    onValueChange={(next) => field.item && (field.item.field = next)}
                  >
                    <Select.Trigger size="sm" aria-label="Field of {chosen.name}" class="h-8 max-w-full min-w-0 overflow-hidden text-transcript-meta">
                      <span class="truncate">{chosenFieldName(chosen, field.item?.field)}</span>
                    </Select.Trigger>
                    <Select.Content align="start" class="max-h-64">
                      {#each chosen.fieldNames as name (name)}
                        <Select.Item value={name} label={name} />
                      {/each}
                    </Select.Content>
                  </Select.Root>
                {/if}
              </div>
            {/if}
            {#if !field.item}
              {@const problem = field.saveAs ? saveNameProblem(vaultItems, field.saveAs.name) : null}
              <div class="flex min-w-0 flex-col" class:interrupt-field={prompt.vault}>
                <div class="interrupt-bar">
                  <div class="min-w-0 flex-1">
                    <Input
                      id={inputId}
                      bind:value={field.value}
                      type={revealed[index] ? "text" : "password"}
                      dictation={false}
                      autocomplete="off"
                      spellcheck={false}
                      data-1p-ignore
                      data-lpignore="true"
                      data-bwignore
                      placeholder={SECRET_PLACEHOLDER}
                      disabled={closed || isSending || !canDrive}
                      aria-describedby="{inputId}-note"
                      bare
                      class="h-8 text-[0.9375rem] pointer-coarse:h-9"
                    />
                  </div>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    class="shrink-0 text-(--muted-foreground) pointer-coarse:tap-area"
                    disabled={closed || isSending || !canDrive}
                    aria-controls={inputId}
                    aria-pressed={revealed[index]}
                    aria-label="{revealed[index] ? 'Hide' : 'Show'} {prompt.name}"
                    title={revealed[index] ? "Hide secret" : "Show secret"}
                    onclick={() => toggleRevealed(index, inputId)}
                  >
                    {#if revealed[index]}<HideIcon size={16} />{:else}<ShowIcon size={16} />{/if}
                  </Button>
                </div>
                {#if prompt.vault}
                  <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[color-mix(in_oklch,var(--foreground)_10%,transparent)] bg-[color-mix(in_oklch,var(--foreground)_2.5%,transparent)] px-3 py-1.5 text-[0.8125rem] pointer-coarse:py-2">
                    <div class="flex min-w-48 flex-1 items-center gap-2">
                      <label class="flex shrink-0 items-center gap-2 text-(--solus-text-secondary)">
                        <Checkbox
                          checked={!!field.saveAs}
                          disabled={closed || isSending || !canDrive}
                          onCheckedChange={(checked) => toggleSave(field, prompt, checked === true)}
                        />
                        {field.saveAs ? "Save to vault as" : "Save to vault"}
                      </label>
                      {#if field.saveAs}
                        <Input
                          bind:value={field.saveAs.name}
                          aria-label="Vault item name for {prompt.name}"
                          aria-invalid={!!problem}
                          placeholder="Item name"
                          dictation={false}
                          autocomplete="off"
                          disabled={closed || isSending || !canDrive}
                          bare
                          class="h-6 flex-1 rounded-md border border-(--input) bg-(--solus-form-input-bg) px-2 font-medium text-(--foreground) shadow-xs/5 transition-colors hover:border-[color-mix(in_oklch,var(--foreground)_25%,transparent)] focus:border-[color-mix(in_oklch,var(--foreground)_32%,transparent)] aria-invalid:border-(--destructive) aria-invalid:text-(--destructive)"
                        />
                      {/if}
                    </div>
                    {#if field.saveAs}
                      <label class="ml-auto flex shrink-0 items-center gap-2 text-(--solus-text-secondary)" title={ALWAYS_ALLOW_AGENTS_HINT}>
                        Always allow agents
                        <span id="{inputId}-always" class="sr-only">{ALWAYS_ALLOW_AGENTS_HINT}</span>
                        <Switch size="sm" bind:checked={field.saveAs.alwaysAllowAgents} disabled={closed || isSending || !canDrive} aria-describedby="{inputId}-always" />
                      </label>
                    {/if}
                  </div>
                {/if}
              </div>
              {#if problem}<p class="m-0 text-transcript-meta text-(--destructive)">{problem}</p>{/if}
            {/if}
            {#if isGroup}
              <div class="flex min-w-0 items-center justify-between gap-3">
                <p id="{inputId}-note" class="m-0 flex min-w-0 items-center gap-1.5 text-transcript-meta text-(--muted-foreground)">
                  {#if prompt.delivery === "file"}
                    <TerminalIcon size={14} class="shrink-0" />
                  {:else}
                    <LockIcon size={14} class="shrink-0" />
                  {/if}
                  {secretPrivacyNote(prompt)}
                </p>
                <button
                  type="button"
                  class="interrupt-link shrink-0"
                  disabled={closed || isSending || !canDrive}
                  aria-label="Decline {prompt.name}"
                  onclick={() => toggleDeclined(field, index)}
                >
                  Decline
                </button>
              </div>
            {/if}
          {/if}
        </div>
      {/each}
    </form>
  {/if}
  {#snippet footer()}
    {#if !request.expired}
      <div class="flex min-w-0 items-center justify-end gap-1">
        {#if isGroup}
          <button type="button" class="interrupt-pill is-text is-deny" disabled={closed || isSending || !canDrive} onclick={() => void send(fields.map(() => null))}>
            Decline all
          </button>
        {:else}
          <p id="secret-request-{request.questionId}-0-note" class="m-0 flex min-w-0 flex-1 items-center gap-1.5 pr-2 text-transcript-meta text-(--solus-text-secondary)">
            {#if prompts[0]?.delivery === "file"}
              <TerminalIcon size={14} class="shrink-0" />
            {:else}
              <LockIcon size={14} class="shrink-0" />
            {/if}
            <span class="min-w-0 text-pretty">{prompts[0] ? secretPrivacyNote(prompts[0]) : ""}</span>
          </p>
          <button
            type="button"
            class="interrupt-pill is-text is-deny"
            disabled={closed || isSending || !canDrive}
            aria-label="Decline {prompts[0]?.name ?? 'secret'}"
            onclick={() => void send([null])}
          >
            Decline
          </button>
        {/if}
        <button
          type="submit"
          form="secret-request-{request.questionId}"
          class="interrupt-pill is-filled"
          disabled={closed || isSending || !canDrive || !isReady}
        >
          {!isGroup && fields[0]?.item ? "Use item" : "Save securely"}
          <span class="interrupt-key">↵</span>
        </button>
      </div>
    {/if}
  {/snippet}
</InterruptCard>
