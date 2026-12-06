<script lang="ts">
  import { checkoutGit, checkoutPlace, pendingClone, isNewChat } from "../../contexts/workspace/run-location";
  import { agentForProject, agentProjectInstance, needsOnlyConnection } from "@solus/contracts/provider-instance-models";
  import { seatProviderOf } from "../../contexts/seats/seats.store.svelte";
  import { OPEN_AGENT_CONNECT_EVENT } from "../../contexts/seats/agent-connection";
  import ConnectAgentPanel from "../seats/ConnectAgentPanel.svelte";
  import { isModelPickerAgentVisible } from "@solus/client-core/model-picker-agents";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import { tick } from "svelte";
  import { modelProfilesStore } from "../../contexts/updates/model-profiles.store.svelte";
  import {
    ChevronDown as CaretDownIcon,
    ChevronRight as CaretRightIcon,
    Check as CheckIcon,
    Code as CodeIcon,
    FileText as ModelMarkIcon,
    Lock as LockIcon,
    Zap as LightningIcon,
  } from "@lucide/svelte";
  import ClaudeIcon from "../ClaudeIcon.svelte";
  import OpenAIBlossom from "./OpenAIBlossom.svelte";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { getSettingsContext, getWorkspaceContext, getAgentContext, getStatusBarContext } from "../../contexts";
  import { agentLabel, buildAgentAvailabilityRows } from "../../lib/agentAvailability";
  import { workPolicy } from "../../contexts/policy/work-policy.svelte";
  import { modelPolicyDenial, withProviderPolicy } from "./lib/policy-locks";
  import {
    REASONING_EFFORT_LABELS,
    isLegacyModel,
    modelLabelFor,
    type AgentMetadata,
    type ReasoningEffort,
    type AgentId,
    type RunConfig,
  } from "@solus/contracts/types";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { cn } from "@solus/workspace-ui/lib/tw";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import PermissionModePicker from "./PermissionModePicker.svelte";
  import { PERMISSION_MODE_DISPLAY } from "../../lib/permission-modes";
  import {
    clampReasoningEffort,
    defaultModelIdFor,
    defaultReasoningFor,
    isSessionSettingsShortcutTarget,
    pickModelIn,
    modelPickerFocusTarget,
    pickClosesModelPicker,
    modelPickerNavigationTarget,
    modelOptionsFor,
    offersFastMode,
    reservedReasoningRows,
    reasoningLevelsFor,
    splitLegacyModels,
    supportsFastModeFor,
    LEGACY_SECTION_VALUE,
    type ModelPickerColumn,
    type ModelPickerFocusReason,
    type PickerSelection,
  } from "./lib/picker-selection";

  const session = getWorkspaceContext();
  const settings = getSettingsContext();
  const agentContext = getAgentContext();
  const statusBar = getStatusBarContext();

  interface Props {
    tabId?: string;
    draftId?: string;
    selection?: PickerSelection;
    isPrimary?: boolean;
    menuSide?: "top" | "bottom";
    modelOnly?: boolean;
    browseAgents?: boolean;
    allowFastMode?: boolean;
    allowPermissionMode?: boolean;
    run?: RunConfig;
    onRun?: (next: RunConfig) => void;
    agents?: AgentMetadata[];
    serverId?: string;
    disabled?: boolean;
    ariaLabel?: string;
    returnFocusOnClose?: boolean;
    onReturnFocus?: () => void;
    class?: string;
    onSelectionChange?: (selection: PickerSelection) => void;
    markedModels?: { modelIds: ReadonlySet<string>; label: string };
  }
  let {
    tabId,
    draftId,
    selection = $bindable(),
    isPrimary = false,
    menuSide = "top",
    modelOnly = false,
    browseAgents = false,
    allowFastMode = true,
    allowPermissionMode = false,
    run,
    onRun,
    agents,
    serverId,
    disabled = false,
    ariaLabel = "Session settings",
    returnFocusOnClose = false,
    onReturnFocus,
    class: className,
    onSelectionChange,
    markedModels,
  }: Props = $props();

  const detached = $derived(selection !== undefined);

  const ctx = $derived(statusBar.ctxFor(tabId ?? ""));
  const sess = $derived(tabId ? session.sessionFor(tabId) : undefined);
  const isBusy = $derived(
    !detached && (sess?.status === "running" || sess?.status === "connecting"),
  );

  let browsedAgent: AgentId | null = $state(null);
  const savedAgent = $derived(selection?.provider ?? ctx.activeAgent);
  const activeAgent = $derived(browsedAgent ?? savedAgent);
  const browsesOtherAgent = $derived(activeAgent !== savedAgent);

  const pickerRun = $derived(sess?.run ?? (draftId ? session.drafts.sessionDrafts.get(draftId)?.run : run));
  const policyHostId = $derived(serverId ?? (tabId || draftId
    ? session.serverIdFor(tabId ?? draftId!)
    : run ? session.serverIdForRun(run) : undefined));
  const policy = $derived(policyHostId ? workPolicy(policyHostId, sess?.organizationId) : null);

  const modelCatalogCwd = $derived(modelOnly || pendingClone(pickerRun) || isNewChat(pickerRun)
    ? undefined
    : checkoutGit(pickerRun)?.repoRoot ?? checkoutPlace(pickerRun)?.path ?? ctx.workingDirectory);
  const catalogMachine = $derived(!agents && policyHostId ? hosts.get(policyHostId).machine : undefined);
  const metadata: Record<string, AgentMetadata | null> = $derived.by(() => {
    const hostAgents = agents ?? (catalogMachine?.state === "ready" ? catalogMachine.value.agents : undefined);
    if (!hostAgents) return catalogMachine ? {} : agentContext.metadata;
    const entries = hostAgents.map((agent) => [agent.id, agentForProject(agent, modelCatalogCwd)] as const);
    return Object.fromEntries(entries);
  });

  const modelMeta = $derived(
    metadata[activeAgent] ?? (policyHostId || detached ? null : agentContext.activeMetadata),
  );
  const connectsAgent = $derived(!!modelMeta && needsOnlyConnection(modelMeta));
  const connectProvider = $derived(
    !modelOnly && connectsAgent && !!policyHostId && (!!agents || catalogMachine?.state === "ready") ? seatProviderOf(activeAgent) : null,
  );
  const modelUnavailable = $derived(!!policyHostId && modelMeta?.available !== true && !connectsAgent);
  const modelUnavailableReason = $derived(
    catalogMachine?.state === "loading" ? "Loading providers…"
      : catalogMachine && catalogMachine.state !== "ready" ? "Could not load providers for this host."
      : modelMeta?.unavailableReason ?? "This provider is unavailable on this host.",
  );
  const models = $derived(
    modelUnavailable || !isModelPickerAgentVisible(activeAgent, Boolean(import.meta.env.DEV)) || (modelOnly && modelMeta?.available === false)
      ? []
      : detached
        ? modelOptionsFor(activeAgent, metadata)
        : (modelMeta?.models ?? []),
  );
  const favoriteModelIds = $derived(new Set(modelMeta ? agentProjectInstance(modelMeta, modelCatalogCwd)?.favoriteModels : undefined));
  const modelSections = $derived.by(() => {
    const favorites = models.filter((model) => favoriteModelIds.has(model.id));
    const others = models.filter((model) => !favoriteModelIds.has(model.id));
    const sections = splitLegacyModels(activeAgent, others, modelMeta?.modelProfiles);
    return { current: [...favorites, ...sections.current], legacy: sections.legacy };
  });
  let legacyExpanded = $state(false);
  const defaultModel = $derived(defaultModelIdFor(activeAgent, metadata, settings.defaultModels[activeAgent]) ?? models[0]?.id ?? null);
  const currentModelId = $derived(
    browsesOtherAgent
      ? null
      : selection
        ? (selection.modelId ?? defaultModel)
        : (ctx.model || defaultModel),
  );
  const savedModelId = $derived(browsesOtherAgent ? (selection?.modelId ?? null) : currentModelId);
  const savedModels = $derived(browsesOtherAgent ? modelOptionsFor(savedAgent, metadata) : models);
  const modelLabel = $derived(
    savedModels.find((m) => m.id === savedModelId)?.label ??
          (savedModelId ? modelLabelFor(savedAgent, savedModelId) : ""),
  );

  const reasoningEffort = $derived(
    selection?.reasoningEffort ?? ctx.reasoningEffort,
  );
  const reasoningLevels = $derived(
    browsesOtherAgent ? reasoningLevelsFor(activeAgent, defaultModel, modelMeta) : detached ? reasoningLevelsFor(activeAgent, currentModelId, modelMeta) : ctx.reasoningLevels,
  );
  const reasoningLabel = $derived(REASONING_EFFORT_LABELS[reasoningEffort] ?? "High");
  const fastMode = $derived(selection?.fastMode ?? ctx.fastMode);
  const permissionMode = $derived((onRun ? statusBar.ctxForRun(run) : ctx).permissionMode);
  const permissionDisplay = $derived(PERMISSION_MODE_DISPLAY[permissionMode]);
  const supportsPermissions = $derived(modelMeta?.capabilities?.permissions !== false);
  const triggerLabel = $derived(allowPermissionMode ? `${ariaLabel} · ${permissionDisplay.label}` : ariaLabel);

  const agentRows = $derived(
    withProviderPolicy(buildAgentAvailabilityRows(metadata, Boolean(import.meta.env.DEV)), policy),
  );
  const agentName = $derived(agentLabel(activeAgent, metadata));

  const isCodex = $derived(savedAgent === "codex");

  let open = $state(false);
  let permissionOpen = $state(false);
  let triggerEl: HTMLButtonElement | null = $state(null);
  let contentEl: HTMLElement | null = $state(null);

  let hoveredModelId: string | null = $state(null);
  let hoveredLevel: ReasoningEffort | null = $state(null);
  const previewReasoning = $derived(
    hoveredModelId && hoveredModelId !== currentModelId
      ? defaultReasoningFor(activeAgent, hoveredModelId, modelMeta)
      : null,
  );
  const previewedModelId = $derived(
    hoveredModelId ?? (hoveredLevel !== null ? currentModelId : null),
  );
  const shownReasoningLevels = $derived(
    modelUnavailable ? [] : hoveredModelId ? reasoningLevelsFor(activeAgent, hoveredModelId, modelMeta) : reasoningLevels,
  );
  const showsFastMode = $derived(
    !modelUnavailable && !connectProvider && allowFastMode && isCodex && supportsFastModeFor(activeAgent, currentModelId, modelMeta),
  );
  const showsFooter = $derived(
    !modelOnly && (allowPermissionMode || (allowFastMode && offersFastMode(agentRows.map((agent) => agent.id), metadata))),
  );
  const reservedLevelRows = $derived(
    Math.max(reservedReasoningRows(agentRows.map((agent) => agent.id), metadata), reasoningLevels.length),
  );

  function openFromShortcut(targetTabId?: string) {
    if (!isSessionSettingsShortcutTarget({ isPrimary, tabId, targetTabId })) return;
    if (triggerEl && triggerEl.offsetParent === null) return;
    if (open) focusPickerRow("shortcut");
    else open = true;
  }

  function openPermissionFromShortcut(targetTabId?: string) {
    if (!allowPermissionMode || !supportsPermissions) return;
    if (!isSessionSettingsShortcutTarget({ isPrimary, tabId, targetTabId })) return;
    if (triggerEl && triggerEl.offsetParent === null) return;
    permissionOpen = true;
    open = true;
  }

  function focusPickerRow(reason: ModelPickerFocusReason) {
    const target = modelPickerFocusTarget({
      reason,
      modelId: currentModelId,
      effort: reasoningEffort,
      levels: modelOnly ? [] : reasoningLevels,
    });
    const rows = [...pickerItems(target.column), ...pickerItems(target.column === "model" ? "reasoning" : "model"), ...pickerItems("footer")];
    const focusTarget = rows.find((row) => row.dataset.pickerValue === target.value)
      ?? pickerItems("model")[0]
      ?? pickerItems("rail").find((row) => !row.hasAttribute("data-disabled"))
      ?? contentEl;
    focusTarget?.focus();
  }

  async function pickModel(modelId: string) {
    selectModel(modelId);
    await tick();
    focusPickerRow("model-picked");
  }

  function selectReasoning(effort: ReasoningEffort) {
    const pendingModelId =
      hoveredModelId && hoveredModelId !== currentModelId ? hoveredModelId : null;
    if (selection && !draftId) {
      const modelId = pendingModelId ?? (browsesOtherAgent ? defaultModel : null);
      if (modelId) pickModelIn(selection, activeAgent, modelId);
      browsedAgent = null;
      selection.modelId ??= currentModelId;
      selection.reasoningEffort = effort;
      onSelectionChange?.(selection);
      return;
    }
    session.updateModelConfig(
      pendingModelId
        ? {
            modelId: pendingModelId,
            reasoningEffort: effort,
          }
        : { reasoningEffort: effort },
      tabId ?? draftId,
    );
  }
  function selectModel(modelId: string) {
    hoveredModelId = null;
    if (selection && !draftId) {
      pickModelIn(selection, activeAgent, modelId);
      browsedAgent = null;
      onSelectionChange?.(selection);
      return;
    }
    session.updateModelConfig({ modelId }, tabId ?? draftId);
  }
  function selectAgent(id: AgentId) {
    legacyExpanded = isLegacyModel(id, defaultModelIdFor(id, metadata, settings.defaultModels[id]), metadata[id]?.modelProfiles);
    if (browseAgents && selection && !draftId) {
      browsedAgent = id === selection.provider ? null : id;
      return;
    }
    if (selection && !draftId) {
      const modelId = defaultModelIdFor(id, metadata, settings.defaultModels[id]);
      selection.provider = id;
      selection.modelId = modelId;
      const run = sess?.run ?? (draftId ? session.drafts.sessionDrafts.get(draftId)?.run : undefined);
      const config = session.config.modelConfigFor(id, modelId, run);
      selection.reasoningEffort = config.reasoningEffort;
      selection.fastMode = config.fastMode;
      onSelectionChange?.(selection);
      return;
    }
    session.config.switchActiveAgent(id, tabId ?? draftId);
  }

  function applyFastMode(modelId: string, enabled: boolean) {
    if (selection && !draftId) {
      if (selection.modelId !== modelId) {
        selection.modelId = modelId;
        selection.reasoningEffort = clampReasoningEffort(
          selection.provider,
          modelId,
          selection.reasoningEffort,
        );
      }
      selection.fastMode = enabled;
      onSelectionChange?.(selection);
      return;
    }
    session.updateModelConfig(
      modelId !== currentModelId ? { modelId, fastMode: enabled } : { fastMode: enabled },
      tabId ?? draftId,
    );
  }

  function setFastMode(enabled: boolean) {
    const modelId = currentModelId;
    if (!modelId) return;
    applyFastMode(modelId, enabled);
    if (!enabled) return;
    toasts.info(`Fast mode on · ${modelLabel}`, {
      id: "codex-fast-mode",
      description: "This can consume your Codex usage allowance more quickly.",
      duration: 5_000,
      closeButton: true,
      action: {
        label: "Turn off",
        onAction: () => applyFastMode(modelId, false),
      },
    });
  }

  function handleCloseAutoFocus(event: Event) {
    if (detached && !returnFocusOnClose && !onReturnFocus) return;
    event.preventDefault();
    if (onReturnFocus) onReturnFocus();
    else requestInputFocus({ tabId });
  }

  function pickerItems(column: ModelPickerColumn): HTMLElement[] {
    return contentEl
      ? Array.from(
          contentEl.querySelectorAll<HTMLElement>(
            `[data-picker-column="${column}"]`,
          ),
        )
      : [];
  }

  function handlePickerKeyDown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const focusedItem =
      event.target instanceof HTMLElement
        ? event.target.closest<HTMLElement>("[data-picker-column]")
        : null;
    const pickerColumn = focusedItem?.dataset.pickerColumn;
    const column: ModelPickerColumn | undefined =
      pickerColumn === "model" || pickerColumn === "reasoning" || pickerColumn === "footer" || pickerColumn === "rail" ? pickerColumn : undefined;
    if (!focusedItem || !column) return;

    const columnItems = pickerItems(column);
    const index = columnItems.indexOf(focusedItem);
    if (index === -1) return;

    const oppositeColumn: ModelPickerColumn =
      column === "model" ? "reasoning" : "model";
    const oppositeItems = pickerItems(oppositeColumn);
    const preferredValue =
      oppositeColumn === "reasoning"
        ? (previewReasoning ?? reasoningEffort)
        : (hoveredModelId ?? currentModelId);
    const preferredOppositeIndex = Math.max(
      0,
      oppositeItems.findIndex(
        (item) => item.dataset.pickerValue === preferredValue,
      ),
    );
    const railRows = pickerItems("rail");
    const destination = modelPickerNavigationTarget({
      key: event.key,
      column,
      index,
      columnLength: columnItems.length,
      oppositeColumnLength: oppositeItems.length,
      preferredOppositeIndex,
      footerLength: pickerItems("footer").length,
      railIndex: railRows.length > 0 ? Math.max(0, railRows.findIndex((row) => row.dataset.pickerValue === activeAgent)) : undefined,
    });
    if (!destination) return;

    event.preventDefault();
    event.stopPropagation();
    pickerItems(destination.column)[destination.index]?.focus();
  }

  $effect(() => {
    const handler = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      openFromShortcut(detail?.tabId);
    };
    window.addEventListener("solus:toggle-session-settings-picker", handler);
    return () =>
      window.removeEventListener("solus:toggle-session-settings-picker", handler);
  });

  $effect(() => {
    const handler = (event: Event) => {
      const sourceId = event instanceof CustomEvent ? event.detail?.sourceId : undefined;
      if (!sourceId || sourceId !== (tabId ?? draftId)) return;
      if (triggerEl && triggerEl.offsetParent === null) return;
      open = true;
    };
    window.addEventListener(OPEN_AGENT_CONNECT_EVENT, handler);
    return () => window.removeEventListener(OPEN_AGENT_CONNECT_EVENT, handler);
  });

  let hadConnectPanel = false;
  $effect(() => {
    const shows = !!connectProvider;
    if (hadConnectPanel && !shows && open) void tick().then(() => focusPickerRow("open"));
    hadConnectPanel = shows;
  });

  $effect(() => {
    const handler = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      openPermissionFromShortcut(detail?.tabId);
    };
    window.addEventListener("solus:toggle-permission-menu", handler);
    return () =>
      window.removeEventListener("solus:toggle-permission-menu", handler);
  });
</script>

{#snippet agentMark(agentId: AgentId, blossomFill = "black")}
  {#if agentId === "claude-code"}
    <ClaudeIcon size={16} />
  {:else if agentId === "codex"}
    <OpenAIBlossom size={16} fill={blossomFill} />
  {:else if agentId === "antigravity"}
    <ProviderMark mark="antigravity" size={16} transparent />
  {:else}
    <CodeIcon size={16} class="flex-shrink-0" />
  {/if}
{/snippet}

{#snippet agentMenuMark(agentId: AgentId)}
  <span class="flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5 {agentId === 'codex' ? '' : 'text-(--solus-accent)'}" aria-hidden="true">
    {@render agentMark(agentId, "currentColor")}
  </span>
{/snippet}

{#snippet modelMark(modelId: string)}
  {#if markedModels?.modelIds.has(modelId)}
    <ModelMarkIcon size={14} class="shrink-0 text-(--solus-accent)" aria-hidden="true" /><span class="sr-only">{markedModels.label}</span>
  {/if}
{/snippet}

<DropdownMenu.Root
  bind:open
  onOpenChange={(nextOpen) => {
    hoveredModelId = null;
    hoveredLevel = null;
    browsedAgent = null;
    if (!nextOpen) permissionOpen = false;
    // Open on the section holding the current choice: a session already running
    // a superseded model must not have to go looking for what it is running.
    if (nextOpen) legacyExpanded = isLegacyModel(activeAgent, currentModelId, modelMeta?.modelProfiles);
    if (nextOpen && policyHostId) void modelProfilesStore.checkForNewModels(policyHostId);
  }}
>
  <DropdownMenu.Trigger {disabled} bind:ref={triggerEl}>
    {#snippet child({ props })}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}

            <button {...tooltipProps} {...props} data-slot="session-chip" type="button" aria-label={triggerLabel} class={cn("flex h-[1.875rem] min-w-0 items-center gap-1.5 overflow-hidden rounded-lg border-[0.5px] border-(--solus-container-border) px-2.5 font-secondary text-workspace-chrome text-(--solus-text-tertiary) transition-[background-color,scale] hover:bg-(--solus-surface-hover) active:scale-[0.96] focus-visible:outline-none focus-visible:bg-(--solus-accent-light) focus-visible:text-(--solus-text-primary)", open && "bg-(--solus-surface-hover)", className)} style="cursor:{disabled ? 'not-allowed' : 'pointer'}">
        <span
        class="flex flex-shrink-0 items-center justify-center {isCodex
            ? fastMode
              ? 'h-5 w-5 text-amber-500 dark:text-amber-300'
              : 'h-5 w-5 rounded-full bg-white text-(--solus-accent)'
            : 'text-(--solus-accent)'}"
        >
          {#if isCodex && fastMode}
            <LightningIcon size={16} fill="currentColor" />
          {:else}
            {@render agentMark(savedAgent)}
          {/if}
        </span>
        <span class="truncate max-w-48 font-medium @max-[22rem]/composer:hidden">{modelOnly ? `${agentLabel(savedAgent, metadata)} · ${modelLabel}` : modelLabel}</span>
        {#if savedModelId}{@render modelMark(savedModelId)}{/if}
        {#if !modelOnly}
          <span class="flex-shrink-0 text-(--solus-text-tertiary) @max-[31rem]/composer:hidden">{reasoningLabel}</span>
        {/if}
        <CaretDownIcon size={12} strokeWidth={1.5} class="ml-auto text-(--solus-text-tertiary) transition-transform duration-150 {open ? 'rotate-180' : ''}" />
      </button>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content value={open ? null : isBusy ? "Changes apply to later work; a provider change applies when you send" : triggerLabel} />
      </TooltipUI.Root>
    {/snippet}
  </DropdownMenu.Trigger>

  <DropdownMenu.Content
    bind:ref={contentEl}
    side={menuSide}
    align="end"
    sideOffset={6}
    class={cn(
      // `text-menu`, not the chrome rung. A menu is a decision surface, and
      // every other menu in the app takes `text-menu` too.
      "flex flex-col overflow-visible p-0 text-menu",
      // Capped to the window, per WP5: anchored in a 356px pane a 452px menu is
      // wider than the pane it drops out of. The cap is honest in any container
      // — it only ever says "never wider than the window".
      modelOnly
        ? "w-[min(21.5rem,calc(100vw-2rem))]"
        : "w-[min(34rem,calc(100vw-2rem))]",
    )}
    onOpenAutoFocus={(event) => {
      event.preventDefault();
      // The shortcut opened the flyout too, and the flyout takes focus.
      if (!permissionOpen) focusPickerRow("open");
    }}
    onCloseAutoFocus={handleCloseAutoFocus}
    onkeydown={handlePickerKeyDown}
    onpointerleave={() => {
      hoveredModelId = null;
      hoveredLevel = null;
    }}
  >
    <div class="flex min-h-0 items-stretch rounded-[inherit]">
      {#if !modelOnly}
        <DropdownMenu.RadioGroup value={activeAgent} aria-label="Agent" class="flex w-12 shrink-0 flex-col items-center gap-1 rounded-l-[inherit] bg-(--solus-menu-rail-bg) p-1.5">
          {#each agentRows as agent (agent.id)}
            <span class="block" title={agent.enabled ? agent.label : agent.reason}>
              <DropdownMenu.RadioItem
                value={agent.id}
                disabled={!agent.enabled}
                aria-label={agent.locked ? `${agent.label}, not connected` : agent.label}
                data-picker-column="rail"
                data-picker-value={agent.id}
                closeOnSelect={pickClosesModelPicker("agent")}
                onSelect={() => selectAgent(agent.id)}
                onfocus={() => { hoveredModelId = null; hoveredLevel = null; }}
                onpointerenter={() => { hoveredModelId = null; hoveredLevel = null; }}
                class="relative size-9 justify-center p-0 data-[state=checked]:bg-(--solus-surface-hover) [&_[data-slot=dropdown-menu-radio-item-indicator]]:hidden"
              >
                <span class="flex size-4.5 shrink-0 items-center justify-center [&_svg]:size-4.5 {agent.id === activeAgent ? (agent.id === 'codex' ? '' : 'text-(--solus-accent)') : 'opacity-55 grayscale'}" aria-hidden="true">
                  {@render agentMark(agent.id, "currentColor")}
                </span>
                {#if agent.locked}
                  <span class="absolute right-0.5 bottom-0.5 flex size-3.5 items-center justify-center rounded-full bg-white text-neutral-600 shadow-[0_0_0_1px_var(--solus-menu-hairline)]" aria-hidden="true">
                    <LockIcon size={9} strokeWidth={2.6} />
                  </span>
                {/if}
              </DropdownMenu.RadioItem>
            </span>
          {/each}
        </DropdownMenu.RadioGroup>
      {/if}
      <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <div class={cn("flex min-h-0 items-stretch", !modelOnly && "min-h-[min(20rem,calc(var(--bits-dropdown-menu-content-available-height)-4rem))]")}>
      {#if connectProvider && policyHostId}
        <ConnectAgentPanel serverId={policyHostId} provider={connectProvider} agentLabel={agentName} modelLabels={modelSections.current.map((model) => model.label)} />
      {:else}
      <div class="relative min-w-0 flex-1">
      <div class={cn("p-1.5", !modelOnly && "absolute inset-0 overflow-y-auto")}>
        <DropdownMenu.RadioGroup value={currentModelId ?? ""}>
          <DropdownMenu.GroupHeading class="flex items-center gap-1.5">
            {#if modelOnly}{@render agentMenuMark(activeAgent)}{/if}
            <span class="min-w-0 truncate">{agentName}</span>
          </DropdownMenu.GroupHeading>
          {#if modelUnavailable}
            <p class="px-2 py-2 text-(--solus-text-tertiary)" role="status">{modelUnavailableReason}</p>
          {/if}
          {#each modelSections.current as model (model.id)}
            {@const denial = modelPolicyDenial(policy, activeAgent, model.id)}
            <DropdownMenu.RadioItem
              value={model.id}
              disabled={denial !== null}
              title={denial ?? undefined}
              data-picker-column="model"
              data-picker-value={model.id}
              closeOnSelect={pickClosesModelPicker("model")}
              onSelect={() => pickModel(model.id)}
              onfocus={() => {
                hoveredModelId = model.id;
                hoveredLevel = null;
              }}
              onpointerenter={() => {
                hoveredModelId = model.id;
                // Back in the model column the level under the cursor is stale —
                // the wash would advertise a pair that isn't on offer.
                hoveredLevel = null;
              }}
              data-menu-preview={previewedModelId === model.id ? "" : undefined}
              class="min-h-9"
            >
              <span class="min-w-0 flex-1 truncate" title={model.label}>{model.label}</span>{@render modelMark(model.id)}
              {#if denial}<span class="shrink-0 text-xs text-(--solus-text-tertiary)">Not allowed</span>{/if}
              {#if previewedModelId === model.id && model.id !== currentModelId}
                <CheckIcon size={12} class="absolute right-2 shrink-0 text-(--solus-accent) opacity-40" />
              {/if}
            </DropdownMenu.RadioItem>
          {/each}
          {#if modelSections.legacy.length > 0}
            <DropdownMenu.Item
              closeOnSelect={false}
              aria-expanded={legacyExpanded}
              data-picker-column="model"
              data-picker-value={LEGACY_SECTION_VALUE}
              onSelect={() => (legacyExpanded = !legacyExpanded)}
              onfocus={() => { hoveredModelId = null; hoveredLevel = null; }}
              onpointerenter={() => { hoveredModelId = null; hoveredLevel = null; }}
              class="min-h-9"
            >
              <span class="min-w-0 flex-1 truncate text-(--solus-text-tertiary)">Legacy models</span>
              <span class="shrink-0 text-(--solus-text-tertiary)">{modelSections.legacy.length}</span>
              <CaretRightIcon size={11} class="shrink-0 text-(--solus-text-tertiary) transition-transform duration-150 {legacyExpanded ? 'rotate-90' : ''}" />
            </DropdownMenu.Item>
            {#if legacyExpanded}
              {#each modelSections.legacy as model (model.id)}
                {@const denial = modelPolicyDenial(policy, activeAgent, model.id)}
                <DropdownMenu.RadioItem
                  value={model.id}
                  disabled={denial !== null}
                  title={denial ?? undefined}
                  data-picker-column="model"
                  data-picker-value={model.id}
                  closeOnSelect={pickClosesModelPicker("model")}
                  onSelect={() => pickModel(model.id)}
                  onfocus={() => {
                    hoveredModelId = model.id;
                    hoveredLevel = null;
                  }}
                  onpointerenter={() => {
                    hoveredModelId = model.id;
                    hoveredLevel = null;
                  }}
                  data-menu-preview={previewedModelId === model.id ? "" : undefined}
                  class="min-h-9"
                >
                  <span class="min-w-0 flex-1 truncate" title={model.label}>{model.label}</span>{@render modelMark(model.id)}
                  {#if denial}<span class="shrink-0 text-xs text-(--solus-text-tertiary)">Not allowed</span>{/if}
                  {#if previewedModelId === model.id && model.id !== currentModelId}
                    <CheckIcon size={12} class="absolute right-2 shrink-0 text-(--solus-accent) opacity-40" />
                  {/if}
                </DropdownMenu.RadioItem>
              {/each}
            {/if}
          {/if}
          {#if !modelUnavailable && modelMeta?.modelsRefreshError}
            <p class="line-clamp-3 px-2 pt-2 pb-1 text-(--solus-text-tertiary)" role="status" title={modelMeta.modelsRefreshError}>Could not refresh models: {modelMeta.modelsRefreshError}</p>
          {/if}
        </DropdownMenu.RadioGroup>
      </div>
      </div>

      {#if !modelOnly}
        <div class="my-2 w-px shrink-0 bg-(--solus-menu-hairline)"></div>

        <div class="flex w-[200px] shrink-0 flex-col overflow-y-auto p-1.5">
          <DropdownMenu.RadioGroup value={previewReasoning ? "" : reasoningEffort}>
            <DropdownMenu.GroupHeading>Reasoning</DropdownMenu.GroupHeading>
            <div style="min-height:{reservedLevelRows * 2.25}rem">
              {#each shownReasoningLevels as level (level)}
                <DropdownMenu.RadioItem
                  value={level}
                  data-picker-column="reasoning"
                  data-picker-value={level}
                  closeOnSelect={pickClosesModelPicker("effort")}
                  onSelect={() => selectReasoning(level)}
                  onfocus={() => (hoveredLevel = level)}
                  onpointerenter={() => (hoveredLevel = level)}
                  data-menu-current={previewReasoning === level ? "" : undefined}
                  style="animation:none"
                  class="min-h-9"
                >
                  <span class="min-w-0 flex-1 truncate">{REASONING_EFFORT_LABELS[level] ?? level}</span>
                  {#if previewReasoning === level}
                    <CheckIcon size={12} class="absolute right-2 shrink-0 text-(--solus-accent) opacity-40" />
                  {/if}
                </DropdownMenu.RadioItem>
              {/each}
            </div>
          </DropdownMenu.RadioGroup>
        </div>
      {:else}
        <div class="w-px shrink-0 bg-(--solus-menu-hairline)"></div>
        <div class="flex w-[152px] shrink-0 flex-col p-1.5">
          <DropdownMenu.RadioGroup value={activeAgent}>
            <DropdownMenu.GroupHeading>Agent</DropdownMenu.GroupHeading>
            {#each agentRows as agent (agent.id)}
              <DropdownMenu.RadioItem value={agent.id} disabled={!agent.enabled} title={agent.enabled ? undefined : agent.reason} closeOnSelect={pickClosesModelPicker("agent")} onSelect={() => selectAgent(agent.id)} class="min-h-9">
                {@render agentMenuMark(agent.id)}
                <span class="min-w-0 flex-1 truncate">{agent.label}</span>
              </DropdownMenu.RadioItem>
            {/each}
          </DropdownMenu.RadioGroup>
        </div>
      {/if}
      {/if}
    </div>
    {#if showsFooter}
      <div class="mx-2.5 h-px shrink-0 bg-(--solus-menu-hairline)"></div>
      <div
        role="none"
        class="flex shrink-0 items-center gap-1 p-1.5"
        onkeydowncapture={handlePickerKeyDown}
        onpointerenter={() => { hoveredModelId = null; hoveredLevel = null; }}
        onfocusin={() => { hoveredModelId = null; hoveredLevel = null; }}
      >
        {#if showsFastMode}
          <DropdownMenu.CheckboxItem
            class="shrink-0 gap-1.5 pr-2.5 data-[state=checked]:bg-(--solus-accent-light) [&_[data-slot=dropdown-menu-checkbox-item-indicator]]:hidden"
            checked={fastMode}
            closeOnSelect={pickClosesModelPicker("fast-mode")}
            onCheckedChange={setFastMode}
            aria-label="Fast mode for {modelLabel}"
            data-picker-column="footer"
            data-picker-value="fast-mode"
          >
            <LightningIcon class={fastMode ? "text-(--solus-accent)" : "text-(--solus-text-tertiary)"} fill={fastMode ? "currentColor" : "none"} />
            <span>Fast mode</span>
          </DropdownMenu.CheckboxItem>
        {/if}
        {#if allowPermissionMode}
          <PermissionModePicker
            {tabId}
            {run}
            {onRun}
            {permissionMode}
            provider={savedAgent}
            lookupRun={run ?? sess?.run ?? (draftId ? session.drafts.sessionDrafts.get(draftId)?.run : undefined)}
            capabilities={modelMeta?.capabilities}
            bind:open={permissionOpen}
          />
        {/if}
      </div>
    {/if}
      </div>
    </div>
  </DropdownMenu.Content>
</DropdownMenu.Root>
