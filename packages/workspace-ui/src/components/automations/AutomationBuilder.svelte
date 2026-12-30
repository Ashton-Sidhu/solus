<script lang="ts">
  import AutomationTarget from "./AutomationTarget.svelte";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import {
    Play as PlayIcon,
    Square as StopIcon,
    LoaderCircle as CircleNotchIcon,
    Check as CheckIcon,
    ChevronDown as CaretDownIcon,
    Pen as PencilSimpleIcon,
  } from "@lucide/svelte";
  import type {
    Automation,
    AutomationAction,
    AutomationPlanRef,
    AutomationRun,
    AutomationTrigger,
    PlanReference,
    WorkReference,
  } from "@solus/contracts/types";
  import {
    REASONING_EFFORT_LABELS,
    worktreeProjectRoot,
  } from "@solus/contracts/types";
  import {
    getWorkspaceContext,
    getAgentContext,
    getPlanStore,
    hosts,
    serversStore,
  } from "../../contexts";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { NOT_YOURS_REASON } from "../../contexts/sharing/resource-roles";
  import { toasts } from "../../lib/toasts";
  import {
    useKeybinding,
    useScope,
  } from "../../lib/keybindings/use-keybinding.svelte";
  import { SubPageCrumbLine } from "../ui/list-page";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { Switch } from "../ui/switch";
  import PromptEditor from "../ui/PromptEditor.svelte";
  import DirectoryPicker from "../pickers/DirectoryPicker.svelte";
  import {
    absoluteTime,
    countdown,
    dayLabel,
    relativeTime,
    runDuration,
    automationRunCwd,
  } from "./lib/automation-format";
  import { automationAgents, runnableAutomationAgent } from "@solus/client-core/model-picker-agents";
  import { ScheduleDraft } from "./lib/schedule-draft.svelte";
  import { ROW, ROW_BUTTON, LABEL, EYEBROW, VALUE } from "./lib/rail-styles";
  import AutomationInstructions from "./AutomationInstructions.svelte";
  import AutomationPreRunScript from "./AutomationPreRunScript.svelte";
  import AutomationRailSelect from "./AutomationRailSelect.svelte";
  import HostCombobox from "../servers/HostCombobox.svelte";
  import { hostOptionForId } from "../servers/lib/host-options";
  import SessionChip from "../pickers/SessionChip.svelte";
  import type { PickerSelection } from "../pickers/lib/picker-selection";
  import AutomationRunChart from "./AutomationRunChart.svelte";
  import AutomationRunHistory from "./AutomationRunHistory.svelte";
  import AutomationScheduleFields from "./AutomationScheduleFields.svelte";
  import { formatSavedAgo } from "../document-shell/saveStatus";
  import {
    automationMachineOptions,
    canSaveAutomationTo,
    NO_MACHINE_LABEL,
    selectableAutomationMachine,
  } from "./lib/automation-machines";

  import { tick, untrack } from "svelte";
  import { checkoutGit } from "../../contexts/workspace/run-location";
  import { hostPathBaseName } from "@solus/contracts/host-path";

  interface Props {
    automation: Automation | null;
    onDone: () => void;
    inline?: boolean;
    onClose?: () => void;
    originServerId?: string;
    originCwd?: string;
  }
  let {
    automation,
    onDone,
    inline = false,
    onClose,
    originServerId,
    originCwd,
  }: Props = $props();

  const SIDEBAR_PANEL_BG =
    "bg-[color:color-mix(in_srgb,var(--solus-container-bg)_90%,color-mix(in_srgb,var(--solus-input-pill-bg)_70%,var(--solus-surface-primary))_10%)]";

  const session = getWorkspaceContext();
  const store = session.automationsStore;
  const defaultServerId = serverConnections.runOnHostId() ?? undefined;
  let selectedServerId = $state(
    untrack(
      () =>
        store.hostFor(automation?.id) ??
        (originServerId ? serverConnections.resolveId(originServerId) : null) ??
        defaultServerId ??
        "",
    ),
  );
  const onlineMachines = $derived(
    serversStore.executionServers.filter((machine) => machine.readiness === "ready"),
  );
  const hostOptions = $derived(
    automationMachineOptions(serversStore.executionServers, (serverId) =>
      hosts.get(serverId)?.supports("automations") === true,
    ),
  );
  const canSaveNew = $derived(canSaveAutomationTo(hostOptions, selectedServerId));
  const selectedHostLabel = $derived.by(
    () =>
      hostOptions.find((option) => option.value === selectedServerId)?.label ??
      (current
        ? (serversStore.hostFor(selectedServerId)?.label ?? selectedServerId)
        : NO_MACHINE_LABEL),
  );
  const selectedHostSupportsAutomations = $derived(
    hosts.get(selectedServerId)?.supports("automations") === true,
  );
  const selectedHostApi = $derived(
    selectedServerId && selectedHostSupportsAutomations
      ? serverConnections.apiFor(selectedServerId)
      : null,
  );

  $effect(() => {
    if (current) return;
    if (onlineMachines.some((machine) => hosts.get(machine.id).capabilityRecord === undefined)) return;
    const next = selectableAutomationMachine(hostOptions, selectedServerId);
    if (next !== selectedServerId) changeHost(next);
  });

  function paneBackToList() {
    onClose?.();
    session.openAutomations();
  }

  useScope("automations", { active: () => inline });
  useKeybinding("automations.close", () => onClose?.(), {
    enabled: () => inline,
  });
  const agentContext = getAgentContext();
  const planStore = getPlanStore();

  let currentId = $state<string | null>(untrack(() => automation?.id ?? null));
  let savedSnapshot = $state<Automation | null>(untrack(() => automation));
  const current = $derived<Automation | null>(
    currentId ? (store.get(currentId) ?? savedSnapshot) : null,
  );
  const automationRef = $derived(current ? { kind: "automation" as const, id: current.id, role: current.role } : null);
  const canEdit = $derived(!automationRef || (hosts.get(selectedServerId)?.me.may("edit", automationRef) ?? true));
  const canEditGate = $derived(canEdit && (!current?.role || current.role === "owner"));
  const canRun = $derived(!automationRef || (hosts.get(selectedServerId)?.me.may("drive", automationRef) ?? true));


  const initial = untrack(() => automation);
  let name = $state(initial?.name ?? "");
  let prompt = $state(initial?.action.prompt ?? "");
  let composerPlanRefs = $state<PlanReference[]>([]);
  let workRefs = $state<WorkReference[]>(initial?.action.workRefs ?? []);
  const planSources = new Map<string, AutomationPlanRef>(
    (initial?.action.planRefs ?? []).map((r) => [r.planId, r]),
  );
  let selection = $state<PickerSelection>({
    provider:
      initial?.action.agentProvider ??
      untrack(() => runnableAutomationAgent(agentContext.agents, undefined)),
    modelId: initial?.action.modelId ?? null,
    reasoningEffort: initial?.action.reasoningEffort ?? "medium",
    fastMode: initial?.action.fastMode ?? false,
  });
  let cwd = $state(
    initial?.action.cwd ?? untrack(() => originCwd) ??
      worktreeProjectRoot(
        checkoutGit(session.activeRun)?.repoRoot ?? session.galleryProjectPath,
      ),
  );
  let targetSessionId = $state(initial?.action.targetSessionId ?? "");
  let delivery = $state<"queue" | "steer">(initial?.action.delivery ?? "queue");
  const supportsTargets = $derived(hosts.get(selectedServerId).supports("automationTargets"));
  const targets = $derived(supportsTargets ? sessionListStore.sessions
    .filter((item) => item.serverId === selectedServerId && !item.cloudOnly && !item.runnerOffline
      && (!item.role || item.role === "owner") && (!current?.organizationId || current.organizationId === item.organizationId))
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt) : []);
  const target = $derived(targets.find((item) => item.sessionId === targetSessionId));

  function changeHost(serverId: string) {
    selectedServerId = serverId;
    targetSessionId = "";
    delivery = "queue";
    pickerOpen = false;
  }

  let gateScript = $state(initial?.action.gateScript ?? "");
  let gateTimeoutSeconds = $state<number | null>(initial?.action.gateTimeoutSeconds ?? 60);
  let useWorktree = $state(initial?.action.useWorktree ?? false);
  let enabled = $state(initial?.enabled ?? true);

  let isEditing = $state(untrack(() => automation === null));
  let titleEl = $state<HTMLInputElement | null>(null);

  const schedule = new ScheduleDraft(initial?.trigger);

  const projectName = $derived(hostPathBaseName(cwd) || cwd);
  const runsKey = $derived(current?.id ?? null);
  const runs = $derived(runsKey ? (store.runs.get(runsKey) ?? []) : []);
  let isRunHistoryExpanded = $state(false);
  $effect(() => {
    isRunHistoryExpanded = false;
    if (runsKey) void store.loadRuns(runsKey);
  });

  let nowTick = $state(Date.now());
  $effect(() => {
    const t = setInterval(() => (nowTick = Date.now()), 30_000);
    return () => clearInterval(t);
  });

  const lastRun = $derived(runs[0] ?? null);

  const nextRunLabel = $derived(
    enabled && current?.nextRunAt
      ? absoluteTime(current.nextRunAt, nowTick)
      : schedule.kind === "manual"
        ? "Manual only"
        : enabled && current && "endsAt" in current.trigger && current.trigger.endsAt
          ? "Schedule ended"
          : "Not scheduled",
  );

  const scheduleNote = $derived.by(() => {
    if (!enabled) return "";
    if (schedule.kind === "manual") return "runs on demand";
    const left = countdown(current?.nextRunAt, nowTick);
    return left ? `next run in ${left}` : "";
  });

  const lastRunLabel = $derived.by(() => {
    if (!current?.lastRunAt) return "Never run";
    const day = dayLabel(current.lastRunAt, nowTick);
    const status = current.lastRunStatus ?? lastRun?.status;
    const duration = lastRun && lastRun.id === current.lastRunId ? runDuration(lastRun) : "";
    if (current.lastRunQueued) return day + " · Queued";
    if (status === "running") return `${day} · still running`;
    if (status === "skipped") return `${day} · skipped`;
    if (status === "cancelled") return `${day} · cancelled`;
    if (status === "failed") return duration ? `${day} · failed after ${duration}` : `${day} · failed`;
    return duration ? `${day} · finished in ${duration}` : day;
  });

  const metaBits = $derived(
    [
      current?.updatedAt ? `Edited ${relativeTime(current.updatedAt, nowTick)}` : "",
      targetSessionId ? "Uses the session folder and permissions" : useWorktree ? "Isolated worktree" : "Runs in place",
      targetSessionId ? "" : `${REASONING_EFFORT_LABELS[selection.reasoningEffort] ?? selection.reasoningEffort} reasoning`,
    ].filter(Boolean),
  );

  function currentAction(): AutomationAction {
    const planRefs = resolvePlanRefs();
    return {
      prompt: prompt.trim(),
      agentProvider: selection.provider,
      modelId: selection.modelId,
      reasoningEffort: selection.reasoningEffort,
      ...(selection.fastMode || current?.action.fastMode ? { fastMode: selection.fastMode } : {}),
      cwd: cwd.trim() || "~",
      useWorktree: !targetSessionId && useWorktree,
      targetSessionId: targetSessionId || null,
      ...(targetSessionId && { delivery }),
      gateScript: gateScript.trim() || null,
      gateTimeoutSeconds: gateTimeoutSeconds ?? 60,
      planRefs: planRefs.length ? planRefs : undefined,
      workRefs: workRefs.length ? workRefs : undefined,
    };
  }

  function handleComposerRefs(
    nextPlanRefs: PlanReference[],
    nextWorkRefs: WorkReference[],
  ) {
    composerPlanRefs = nextPlanRefs;
    workRefs = nextWorkRefs;
  }

  function resolvePlanRefs(): AutomationPlanRef[] {
    if (!isEditing) return [...planSources.values()];
    const refs = composerPlanRefs.map((r) => {
      const cached = planSources.get(r.planId);
      if (cached?.filePath || cached?.content) {
        return cached.title === r.title
          ? cached
          : { ...cached, title: r.title };
      }
      const plan = planStore.get(r.planId);
      const resolved: AutomationPlanRef = {
        planId: r.planId,
        title: r.title,
        filePath: plan?.filePath,
        content: plan?.filePath ? undefined : plan?.content,
      };
      planSources.set(r.planId, resolved);
      return resolved;
    });
    const live = new Set(composerPlanRefs.map((r) => r.planId));
    for (const id of planSources.keys())
      if (!live.has(id)) planSources.delete(id);
    return refs;
  }

  let isSaving = $state(false);
  let lastSavedAt = $state<number | null>(
    untrack(() => {
      const saved = automation ? Date.parse(automation.updatedAt) : NaN;
      return Number.isFinite(saved) ? saved : null;
    }),
  );
  let savedStatusNow = $state(Date.now());
  $effect(() => {
    if (lastSavedAt === null) return;
    const interval = setInterval(() => {
      savedStatusNow = Date.now();
    }, 10_000);
    return () => clearInterval(interval);
  });

  async function ensureCreated(): Promise<string | null> {
    if (current) return current.id;
    if (!canSaveNew) return null;
    const trigger = schedule.build();
    const created = await store.create(
      selectedServerId,
      name.trim() || "Untitled automation",
      currentAction(),
      "error" in trigger ? { type: "manual" } : trigger,
      enabled,
    );
    savedSnapshot = created;
    currentId = created.id;
    return created.id;
  }

  async function persist(patch: {
    name?: string;
    enabled?: boolean;
    action?: Partial<AutomationAction>;
    trigger?: AutomationTrigger;
  }) {
    if (!current && !name.trim() && !prompt.trim()) return;
    if (!current && !canSaveNew) return;
    if (!canEdit) return;
    isSaving = true;
    try {
      if (!current) {
        await ensureCreated();
      } else {
        await store.update(current.id, patch);
        savedSnapshot = store.get(current.id) ?? savedSnapshot;
      }
      lastSavedAt = Date.now();
      savedStatusNow = lastSavedAt;
    } catch (e: any) {
      if (patch.action && current) {
        targetSessionId = current.action.targetSessionId ?? "";
        delivery = current.action.delivery ?? "queue";
      }
      toasts.error("Couldn't save automation", { description: String(e?.message ?? e) });
    } finally {
      isSaving = false;
    }
  }

  function commitName() {
    void persist({ name: name.trim() || "Untitled automation" });
  }
  function commitAction() {
    void persist({ action: currentAction() });
  }
  function commitPreRunScript() {
    const saved = current?.action;
    if (
      gateScript.trim() === (saved?.gateScript ?? "") &&
      gateTimeoutSeconds === (saved?.gateTimeoutSeconds ?? 60)
    ) return;
    commitAction();
  }
  function commitTrigger() {
    const t = schedule.build();
    if ("error" in t) {
      toasts.error("Couldn't schedule automation", { description: t.error });
      return;
    }
    void persist({ trigger: t });
  }

  function setEnabled(next: boolean) {
    enabled = next;
    void persist({ enabled });
  }

  function beginEdit() {
    isEditing = true;
    void tick().then(() => titleEl?.focus());
  }

  function endEdit() {
    if (name.trim() !== (current?.name ?? "")) commitName();
    if (prompt.trim() !== (current?.action.prompt ?? "")) commitAction();
    else commitPreRunScript();
    isEditing = false;
  }

  let running = $state(false);
  const isRunning = $derived(running || current?.lastRunStatus === "running");

  async function runNow() {
    const id = await ensureCreated();
    if (!id) return;
    running = true;
    try {
      await store.runNow(id);
    } catch (e: any) {
      toasts.error("Couldn't run automation", { description: String(e?.message ?? e) });
    } finally {
      running = false;
    }
  }

  let cancelling = $state(false);
  async function cancelRun() {
    const id = current?.id;
    if (!id) return;
    cancelling = true;
    try {
      await store.cancel(id);
    } catch (e: any) {
      toasts.error("Couldn't stop automation", { description: String(e?.message ?? e) });
    } finally {
      cancelling = false;
    }
  }

  let pickerOpen = $state(false);
  let pickerTriggerEl: HTMLButtonElement | null = $state(null);

  function closePicker() {
    pickerOpen = false;
    requestAnimationFrame(() => pickerTriggerEl?.focus());
  }

  function handlePickerSelect(dir: string) {
    cwd = dir;
    closePicker();
    commitAction();
  }

  function openRunSession(run: AutomationRun) {
    if (!run.sessionId) return;
    const automationCwd = current?.action.cwd ?? cwd;
    void session.opening.resumeSession({
      provider: run.targetProvider ?? current?.action.agentProvider ?? selection.provider,
      serverId: selectedServerId,
      sessionId: run.sessionId,
      slug: null,
      firstMessage: name || "Automation run",
      lastTimestamp: new Date().toISOString(),
      size: 0,
      cwd: run.targetCwd ?? automationRunCwd(run, automationCwd, hosts.get(selectedServerId)?.machineInfo?.homePath),
      projectPath: "",
    });
    if (inline) onClose?.();
    else session.router.close("automations");
  }
</script>

{#snippet saveStatus()}
  <span
    class="inline-flex shrink-0 items-center gap-[0.3125rem] text-xs whitespace-nowrap text-muted-foreground select-none"
    aria-live="polite"
    role="status"
  >
    {#if isSaving}
      <CircleNotchIcon size={11} class="animate-spin" aria-hidden="true" />
      <span>Saving…</span>
    {:else if !current && !canSaveNew}
      <span>{NO_MACHINE_LABEL}</span>
    {:else if lastSavedAt !== null}
      <CheckIcon size={11} />
      <span>{formatSavedAgo(lastSavedAt, savedStatusNow)}</span>
    {/if}
  </span>
{/snippet}

{#snippet chromeBar()}
  <SubPageCrumbLine
    page="automations"
    onOpenPage={inline ? paneBackToList : onDone}
    leaf={name || "Untitled automation"}
    actions={saveStatus}
    divided={false}
  />
{/snippet}

{#snippet titleBlock()}
  <div
    class="flex items-start justify-between gap-7 @max-[43.75rem]:flex-col @max-[43.75rem]:items-start @max-[43.75rem]:gap-3.5"
  >
    <div class="flex min-w-0 flex-1 flex-col gap-2.5">
      <div class="flex items-center gap-2">
        <span
          class="text-xs font-normal uppercase {enabled
 ? 'text-[color:color-mix(in_oklab,var(--chart-3)_72%,var(--foreground))]'
 : 'text-muted-foreground'}">{current?.archivedAt ? "Archived" : enabled ? "Active" : "Paused"}</span
        >
        {#if scheduleNote}
          <span class="truncate text-xs text-muted-foreground"
            >· {scheduleNote}</span
          >
        {/if}
      </div>
      {#if isEditing}
        <Input
          bind:ref={titleEl}
          bare
          class="-ml-1.5 w-full rounded-lg px-1.5 text-2xl max-md:text-2xl font-medium leading-[1.1] text-foreground [outline:0.0625rem_solid_transparent] transition-[outline-color,background-color] duration-120 placeholder:text-muted-foreground hover:bg-muted focus-visible:bg-transparent focus-visible:[outline-color:color-mix(in_srgb,var(--solus-accent)_55%,transparent)]"
          type="text"
          bind:value={name}
          onblur={commitName}
          placeholder="Untitled automation"
          aria-label="Automation name"
          autocomplete="off"
        />
      {:else}
        <h1
          class="m-0 text-2xl font-medium leading-[1.1] text-foreground"
        >
          {name || "Untitled automation"}
        </h1>
      {/if}
    </div>

    <div class="flex shrink-0 items-center gap-1.5 pt-4 @max-[43.75rem]:pt-0">
      {#if isEditing}
        <Button
          variant="outline"
          class="h-[2.0625rem] shrink-0 rounded-full text-workspace-chrome gap-1.5 border-border/85 bg-transparent px-3 font-medium text-[color:color-mix(in_oklab,var(--foreground)_85%,var(--muted-foreground))] dark:bg-transparent"
          onclick={endEdit}
        >
          <CheckIcon size={12} />
          Done
        </Button>
      {:else}
        <Button
          variant="outline"
          class="h-[2.0625rem] shrink-0 rounded-full text-workspace-chrome gap-1.5 border-border/85 bg-transparent px-3 font-medium text-[color:color-mix(in_oklab,var(--foreground)_85%,var(--muted-foreground))] dark:bg-transparent"
          onclick={beginEdit}
          disabled={!canEdit}
          title={canEdit ? undefined : NOT_YOURS_REASON}
        >
          <PencilSimpleIcon size={12} />
          Edit
        </Button>
      {/if}

      {#if isRunning}
        <Button
          variant="destructive"
          class="h-[2.0625rem] shrink-0 rounded-full text-workspace-chrome gap-1.5 px-3.5 font-medium"
          onclick={cancelRun}
          disabled={cancelling || !canRun}
          title={canRun ? undefined : NOT_YOURS_REASON}
          aria-label="Stop run"
        >
          {#if cancelling}
            <CircleNotchIcon size={12} class="animate-spin" />
            Stopping…
          {:else}
            <StopIcon size={11} />
            Stop
          {/if}
        </Button>
      {:else}
        <Button
          class="h-[2.0625rem] shrink-0 rounded-full text-workspace-chrome gap-[0.4375rem] pr-[0.9375rem] pl-[0.8125rem] font-medium hover:bg-[color:color-mix(in_oklab,var(--primary)_89%,black)]"
          onclick={runNow}
          disabled={(!current && !canSaveNew) || !canRun}
          title={canRun ? undefined : NOT_YOURS_REASON}
          aria-label="Run now"
        >
          <PlayIcon size={11} />
          Run now
        </Button>
      {/if}
    </div>
  </div>
{/snippet}

{#snippet statStrip()}
  <div
    class="mt-6 grid grid-cols-[auto_auto_1fr] items-center gap-x-10 gap-y-3.5 border-y border-border/60 py-4 @max-[43.75rem]:grid-cols-1 @max-[43.75rem]:gap-4"
  >
    <div class="flex min-w-0 flex-col gap-1">
      <span class={EYEBROW}>Next</span>
      <span class="text-workspace-chrome font-medium">{nextRunLabel}</span>
    </div>
    <div class="flex min-w-0 flex-col gap-1">
      <span class={EYEBROW}>Last</span>
      <span class="text-workspace-chrome font-medium">{lastRunLabel}</span>
    </div>
    <div
      class="flex min-w-0 flex-col gap-1.5 justify-self-end @max-[43.75rem]:justify-self-stretch"
    >
      <span class={EYEBROW}>Recent runs</span>
      <AutomationRunChart {runs} />
    </div>
  </div>
{/snippet}

{#snippet instructionsBlock()}
  <div class="mt-8.5 flex flex-col gap-4.5">
    <div class="flex items-baseline gap-2.5">
      <span class={EYEBROW}>Instructions</span>
      <span class="text-xs text-muted-foreground/80"
        >given to the agent on every run</span
      >
    </div>

    {#if isEditing}
      <div class="-ml-2 flex min-h-[16rem] w-full flex-col rounded-lg bg-transparent px-2 [outline:0.0625rem_solid_transparent] transition-[outline-color,background-color] duration-120 [&_[data-testid=message-input]]:flex [&_[data-testid=message-input]]:min-h-0 [&_[data-testid=message-input]]:flex-1 [&_.cm-editor]:min-h-0 [&_.cm-editor]:flex-1 [&_.cm-scroller]:max-h-none! [&_.cm-content]:min-h-full [&_.cm-content]:![font-weight:400] [&_.cm-content]:![font-size:var(--text-sm)] [&_.cm-content]:![line-height:1.75]">
        <PromptEditor
          value={prompt}
          onValueChange={(md) => (prompt = md)}
          onRefsChange={handleComposerRefs}
          onBlur={commitAction}
          enterInsertsNewline
          pluginCommands={session.pluginCommands}
          provider={target?.opensWith.provider ?? selection.provider}
          workingDirectory={target?.opensWith.cwd ?? cwd}
          menuPlacement="down"
          dictation
          placeholder="What should the agent do each run? Use @ for files, / for skills, # for plans, % for docs, ! for PRs."
        />
      </div>
    {:else if prompt.trim()}
      <AutomationInstructions markdown={prompt} />
    {:else}
      <button
        type="button"
        class="-ml-1.5 cursor-pointer self-start rounded-lg border-0 bg-transparent px-1.5 py-1 text-workspace-chrome text-muted-foreground transition-colors duration-100 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)]"
        onclick={beginEdit}>Write what the agent should do each run…</button
      >
    {/if}

    <div
      class="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground/88"
    >
      {#each metaBits as bit, i (i)}
        {#if i > 0}<span class="opacity-40" aria-hidden="true">·</span>{/if}
        <span>{bit}</span>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet railCard()}
  <div
    class="flex flex-col rounded-2xl bg-(--solus-menu-bg) shadow-[shadow:var(--solus-menu-shadow)] @max-[65rem]:flex-row @max-[65rem]:flex-wrap @max-[65rem]:gap-x-4"
  >
    <div class="flex min-w-0 flex-col p-1.5 @max-[65rem]:min-w-[14.375rem] @max-[65rem]:flex-1 @max-[65rem]:basis-[15.625rem]">
      <AutomationScheduleFields
        {schedule}
        {enabled}
        onEnabledChange={setEnabled}
        onCommit={commitTrigger}
        disabled={!canEdit}
      />
    </div>

    <div class="mx-2.5 h-px shrink-0 bg-(--solus-menu-hairline) @max-[65rem]:hidden"></div>

    <div class="flex min-w-0 flex-col p-1.5 @max-[65rem]:min-w-[14.375rem] @max-[65rem]:flex-1 @max-[65rem]:basis-[15.625rem]">
      <span class="menu-heading">Setup</span>
      <div class="flex flex-col">
        {#if current}
          <div class={ROW}>
            <span class={LABEL}>Machine</span>
            <span class={VALUE}>{selectedHostLabel}</span>
          </div>
        {:else}
          <HostCombobox
            label="Machine"
            options={hostDisplay.rows(hostOptions, (host) => host.value).map((host) => ({ ...hostOptionForId(host.value, serversStore.hostFor(host.value)?.label ?? host.label, serversStore), disabled: host.disabled }))}
            selected={selectedServerId ? [selectedServerId] : []}
            canPin
            onSelect={changeHost}
          >
            {#snippet trigger({ props })}
              <button {...props} type="button" class={ROW_BUTTON}>
                <span class={LABEL}>Machine</span>
                <span class="ml-auto {VALUE}">{selectedHostLabel}</span>
                <CaretDownIcon size={12} strokeWidth={1.5} class="shrink-0 text-(--solus-text-tertiary)" />
              </button>
            {/snippet}
          </HostCombobox>
        {/if}

        {#if supportsTargets || targetSessionId}
          <AutomationTarget
            {targetSessionId}
            {delivery}
            disabled={!canEditGate || isSaving || !supportsTargets}
            sessions={targets}
            onChange={(id, mode) => {
              targetSessionId = id;
              delivery = mode;
              commitAction();
            }}
          />
        {/if}
        {#if !targetSessionId}
          <button
            bind:this={pickerTriggerEl}
            type="button"
            disabled={!selectedHostApi}
            class="{ROW_BUTTON} disabled:opacity-50"
            onclick={() => (pickerOpen = true)}
            title={cwd}
          >
            <span class={LABEL}>Project</span>
            <span class="ml-auto {VALUE}">{projectName}</span>
          </button>

          <div class={ROW}>
            <span class={LABEL}>Model</span>
            <SessionChip
              bind:selection
              agents={automationAgents(agentContext.agents)}
              serverId={selectedServerId}
              menuSide="bottom"
              ariaLabel="Automation agent, model and reasoning"
              disabled={!canEdit}
              class="-mr-1.5 h-7 border-0 px-1.5 text-(--solus-text-secondary) pointer-coarse:h-10"
              onSelectionChange={commitAction}
            />
          </div>

          <div class={ROW}>
            <span class={LABEL}>Worktree</span>
            <Switch
              checked={useWorktree}
              onCheckedChange={(v) => {
                useWorktree = v;
                commitAction();
              }}
              size="default"
              aria-label="Run each fire on an isolated git branch"
              title="Run each fire on an isolated git branch"
            />
          </div>
        {/if}
      </div>
    </div>

    <div class="mx-2.5 h-px shrink-0 bg-(--solus-menu-hairline) @max-[65rem]:hidden"></div>

    <div class="flex min-w-0 flex-col p-1.5 @max-[65rem]:min-w-[14.375rem] @max-[65rem]:flex-1 @max-[65rem]:basis-[15.625rem]">
      <AutomationRunHistory
        {runs}
        expanded={isRunHistoryExpanded}
        onToggle={() => (isRunHistoryExpanded = !isRunHistoryExpanded)}
        onOpen={openRunSession}
      />
    </div>
  </div>
{/snippet}

<div
  class="@container flex min-h-0 flex-1 flex-col text-workspace-chrome {inline
 ? `h-full ${SIDEBAR_PANEL_BG}`
 : ''}"
>
  {@render chromeBar()}
  <div class="flex min-h-0 flex-1 items-start justify-center gap-16 overflow-y-auto px-14 pt-12 pb-18 overscroll-y-contain pointer-coarse:gap-7.5 pointer-coarse:px-5 pointer-coarse:pt-5.5 pointer-coarse:pb-9 @max-[65rem]:flex-col @max-[65rem]:items-stretch @max-[65rem]:justify-start @max-[65rem]:gap-7.5 @max-[65rem]:px-7 @max-[65rem]:pt-7 @max-[65rem]:pb-11 @max-[43.75rem]:px-5 @max-[43.75rem]:pt-5.5 @max-[43.75rem]:pb-9">
    <main class="flex w-full min-w-0 max-w-[53.75rem] flex-1 flex-col @max-[65rem]:max-w-none @max-[65rem]:flex-none">
      {@render titleBlock()}
      {@render statStrip()}
      {#if schedule.kind !== "manual" && (gateScript.trim() || (isEditing && canEditGate))}
        <AutomationPreRunScript
          bind:script={gateScript}
          bind:timeoutSeconds={gateTimeoutSeconds}
          isEditing={isEditing && canEditGate}
          onCommit={commitPreRunScript}
        />
      {/if}
      {@render instructionsBlock()}
    </main>
    <aside class="w-[21.25rem] shrink-0 @max-[65rem]:w-auto">
      {@render railCard()}
    </aside>
  </div>
</div>

{#if selectedHostApi}
<DirectoryPicker
  bind:open={pickerOpen}
  onClose={closePicker}
  onSelect={handlePickerSelect}
  initialPath={cwd}
  title="Choose automation project"
  actionLabel="Use project"
  api={selectedHostApi}
  hostLabel={selectedHostLabel}
  serverId={selectedServerId}
/>
{/if}
