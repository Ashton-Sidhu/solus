<script lang="ts">
  /** One action of a webhook (docs/plans/webhooks.md §3.1, §3.2): its type and
   *  fields, up to 16 filters that must all match, and its prompt template. */
  import {
    AppWindow as AppWindowIcon,
    ChevronRight as ChevronRightIcon,
    MessageSquarePlus as StartSessionIcon,
    Plus as PlusIcon,
    Send as SendIcon,
    Trash2 as TrashIcon,
    Workflow as WorkflowIcon,
  } from "@lucide/svelte";
  import { WEBHOOK_MAX_FILTERS } from "@solus/contracts/webhooks";
  import type { Automation } from "@solus/contracts/types";
  import type { AppSummary } from "@solus/contracts/apps";
  import { untrack } from "svelte";
  import { appsStore } from "../../contexts/apps/apps.store.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { Textarea } from "../ui/textarea";
  import { Switch } from "../ui/switch";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import WebhookProjectSelect from "./WebhookProjectSelect.svelte";
  import { actionTypeHint, actionTypeLabel, WEBHOOK_ACTION_TYPES } from "./lib/webhooks-view";
  import { appMutationNames, FILTER_OPS, filterOpLabel, REASONING_EFFORTS, type ActionDraft } from "./lib/webhook-draft";

  let {
    action = $bindable(),
    index,
    serverId,
    automations,
    apps,
    disabled = false,
    showEnabled = true,
    onRemove,
  }: {
    action: ActionDraft;
    index: number;
    /** The webhook's host: an action runs there. */
    serverId: string;
    /** The automations of the webhook's host, for `run_automation`. */
    automations: Automation[];
    /** The apps of the webhook's host, for `call_app`. */
    apps: AppSummary[];
    disabled?: boolean;
    /** A saved action can be turned off; a new one starts on. */
    showEnabled?: boolean;
    onRemove?: () => void;
  } = $props();

  const TYPE_ICONS = { start_session: StartSessionIcon, send_to_session: SendIcon, run_automation: WorkflowIcon, call_app: AppWindowIcon };
  // Conditions are optional: closed until the person opens them, or an action has some.
  let areConditionsOpen = $state(untrack(() => action.filters.length > 0));

  const providerChoices: { value: ActionDraft["agentProvider"]; label: string }[] = [
    { value: "", label: "Choose" },
    { value: "claude-code", label: "Claude Code" },
    { value: "codex", label: "Codex" },
  ];
  const effortChoices: { value: ActionDraft["reasoningEffort"]; label: string }[] = [
    { value: "", label: "Choose" },
    ...REASONING_EFFORTS.map((effort) => ({ value: effort, label: effort })),
  ];
  const opChoices: { value: ActionDraft["filters"][number]["op"]; label: string }[] = [
    { value: "", label: "Choose" },
    ...FILTER_OPS.map((op) => ({ value: op, label: filterOpLabel(op) })),
  ];
  const automationChoices = $derived([
    { value: "", label: "Choose" },
    ...automations.map((automation) => ({ value: automation.id, label: automation.name })),
  ]);
  const appChoices = $derived([
    { value: "", label: "Choose" },
    ...apps.map((app) => ({ value: app.id, label: app.name })),
  ]);
  // The mutations come from the descriptor of the chosen app's active version.
  $effect(() => {
    const hostId = serverId;
    const appId = action.type === "call_app" ? action.appId : "";
    if (appId) untrack(() => appsStore.ensureState(hostId, appId));
  });
  const mutations = $derived(action.appId ? appMutationNames(appsStore.stateFor(serverId, action.appId)?.descriptor) : []);
  // A saved operation stays a choice while the descriptor loads, or after a deploy removed it.
  const operationChoices = $derived([
    { value: "", label: "Choose" },
    ...(action.operation && !mutations.includes(action.operation) ? [action.operation] : []).concat(mutations).map((name) => ({ value: name, label: name })),
  ]);
</script>

<div class="flex flex-col gap-4 rounded-lg border border-border/60 p-4">
  <div class="flex items-center gap-2">
    <span class="text-sm font-medium">Action {index + 1}</span>
    {#if showEnabled}
      <label class="ml-2 flex items-center gap-2 text-sm text-muted-foreground">
        <Switch bind:checked={action.enabled} {disabled} aria-label="Action {index + 1} on" />
        On
      </label>
    {/if}
    {#if onRemove}
      <Button size="icon-sm" variant="ghost" class="ml-auto text-muted-foreground hover:text-destructive pointer-coarse:tap-area" aria-label="Remove action {index + 1}" {disabled} onclick={onRemove}>
        <TrashIcon size={14} />
      </Button>
    {/if}
  </div>

  <div role="radiogroup" aria-label="Action {index + 1} type" class="grid grid-cols-2 gap-2 @min-[40rem]/pane:grid-cols-4">
    {#each WEBHOOK_ACTION_TYPES as type (type)}
      {@const TypeIcon = TYPE_ICONS[type]}
      <button
        type="button"
        role="radio"
        aria-checked={action.type === type}
        {disabled}
        onclick={() => (action.type = type)}
        class="flex min-w-0 cursor-pointer flex-col items-start gap-0.5 overflow-hidden rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11 {action.type === type
          ? 'border-primary bg-primary/5'
          : 'border-border/60 hover:bg-[var(--wash-1)]'}"
      >
        <span class="flex w-full min-w-0 items-center gap-1.5">
          <TypeIcon size={14} class="shrink-0 {action.type === type ? 'text-primary' : 'text-muted-foreground'}" aria-hidden="true" />
          <span class="truncate text-sm font-medium text-foreground">{actionTypeLabel(type)}</span>
        </span>
        <span class="w-full text-xs text-muted-foreground">{actionTypeHint(type)}</span>
      </button>
    {/each}
  </div>

  {#if action.type === "start_session"}
    <div class="flex flex-wrap items-end gap-2">
      <div class="flex flex-col gap-1">
        <span class="text-xs text-muted-foreground">Agent</span>
        <SettingsSelect compact ariaLabel="Agent" options={providerChoices} value={action.agentProvider} {disabled} onSelect={(provider) => (action.agentProvider = provider)} />
      </div>
      <label class="flex flex-col gap-1">
        <span class="text-xs text-muted-foreground">Model (empty uses the default)</span>
        <Input bind:value={action.modelId} {disabled} class="h-7 w-48" aria-label="Model" />
      </label>
      <div class="flex flex-col gap-1">
        <span class="text-xs text-muted-foreground">Reasoning effort</span>
        <SettingsSelect compact ariaLabel="Reasoning effort" options={effortChoices} value={action.reasoningEffort} {disabled} onSelect={(effort) => (action.reasoningEffort = effort)} />
      </div>
    </div>
    <div class="flex flex-col gap-1">
      <span class="text-xs text-muted-foreground">Project the session works in</span>
      <WebhookProjectSelect {serverId} bind:value={action.cwd} emptyLabel="Choose a project" ariaLabel="Action {index + 1} project" {disabled} />
    </div>
    <label class="flex items-center gap-2 text-sm">
      <Switch bind:checked={action.useWorktree} {disabled} aria-label="Use a new worktree" />
      Use a new worktree
    </label>
  {:else if action.type === "send_to_session"}
    <label class="flex flex-col gap-1">
      <span class="text-xs text-muted-foreground">Session ID</span>
      <Input bind:value={action.sessionId} {disabled} class="h-7 font-mono text-xs" aria-label="Session ID" />
    </label>
  {:else if action.type === "run_automation"}
    <div class="flex flex-col gap-1">
      <span class="text-xs text-muted-foreground">Automation</span>
      <SettingsSelect compact ariaLabel="Automation" options={automationChoices} value={action.automationId} {disabled} onSelect={(automationId) => (action.automationId = automationId)} />
    </div>
  {:else if action.type === "call_app"}
    <div class="flex flex-wrap items-end gap-2">
      <div class="flex flex-col gap-1">
        <span class="text-xs text-muted-foreground">App</span>
        <SettingsSelect
          compact
          ariaLabel="App"
          options={appChoices}
          value={action.appId}
          {disabled}
          onSelect={(appId) => {
            if (appId !== action.appId) action.operation = "";
            action.appId = appId;
          }}
        />
      </div>
      <div class="flex flex-col gap-1">
        <span class="text-xs text-muted-foreground">Mutation</span>
        <SettingsSelect compact ariaLabel="Mutation" options={operationChoices} value={action.operation} disabled={disabled || !action.appId} onSelect={(operation) => (action.operation = operation)} />
      </div>
    </div>
    <span class="text-xs text-muted-foreground">The mutation gets the headers, the query, and the body of the request as its input.</span>
  {/if}

  {#if action.type && action.type !== "call_app"}
    <label class="flex flex-col gap-1.5">
      <span class="text-sm font-medium text-foreground">Prompt</span>
      <Textarea
        bind:value={action.template}
        {disabled}
        rows={4}
        placeholder={"Review the pull request {{body.pull_request.html_url}} and leave comments."}
        class="font-mono text-xs"
        aria-label="Action {index + 1} prompt"
      />
      <span class="text-xs text-muted-foreground">
        Put request values in with {"{{body.path}}"}, {"{{headers.name}}"}, or {"{{query.name}}"}; {"{{body}}"} is the whole body. Request text is not safe: the tags help the agent, but they do not make sure that it ignores the text.
      </span>
    </label>
  {/if}

  {#if action.type}
    <div class="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={areConditionsOpen}
        onclick={() => (areConditionsOpen = !areConditionsOpen)}
        class="flex cursor-pointer items-center gap-1 self-start rounded text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
      >
        <ChevronRightIcon size={14} class="transition-transform {areConditionsOpen ? 'rotate-90' : ''}" />
        Only when… {#if action.filters.length > 0}<span class="tabular-nums">({action.filters.length})</span>{/if}
      </button>
      {#if areConditionsOpen}
        <span class="text-xs text-muted-foreground">
          Every condition must match. With none, the action runs for every request. A path is like headers.x-github-event or body.labels[].name.
        </span>
        {#each action.filters as filter, filterIndex (filterIndex)}
          <div class="flex flex-wrap items-center gap-2">
            <Input bind:value={filter.path} {disabled} placeholder="Path" class="h-7 w-56 font-mono text-xs" aria-label="Condition {filterIndex + 1} path" />
            <SettingsSelect compact ariaLabel="Condition {filterIndex + 1} operator" options={opChoices} value={filter.op} {disabled} onSelect={(op) => (filter.op = op)} />
            {#if filter.op !== "exists"}
              <Input
                bind:value={filter.value}
                {disabled}
                placeholder={filter.op === "in" ? "Values, with commas" : "Value"}
                class="h-7 w-56 font-mono text-xs"
                aria-label="Condition {filterIndex + 1} value"
              />
            {/if}
            <Button size="icon-sm" variant="ghost" class="text-muted-foreground hover:text-destructive pointer-coarse:tap-area" aria-label="Remove condition {filterIndex + 1}" {disabled} onclick={() => action.filters.splice(filterIndex, 1)}>
              <TrashIcon size={14} />
            </Button>
          </div>
        {/each}
        {#if action.filters.length < WEBHOOK_MAX_FILTERS}
          <Button size="sm" variant="ghost" class="self-start text-muted-foreground pointer-coarse:min-h-11" {disabled} onclick={() => action.filters.push({ path: "", op: "", value: "" })}>
            <PlusIcon size={14} /> Add condition
          </Button>
        {/if}
      {/if}
    </div>
  {/if}
</div>
