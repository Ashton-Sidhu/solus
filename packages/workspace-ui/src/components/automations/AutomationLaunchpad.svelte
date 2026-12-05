<script lang="ts">
  import {
    Pen as PencilSimpleIcon,
    Clock as ClockIcon,
    Play as PlayIcon,
    Plus as PlusIcon,
    ArrowRight as ArrowRightIcon,
    Check as CheckIcon,
    LoaderCircle as CircleNotchIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import type { Automation } from "@solus/contracts/types";
  import { getAgentContext, getWorkspaceContext } from "../../contexts";
  import { NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
  import { toasts } from "../../lib/toasts";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { readSessionMeta } from "@solus/client-core/session-meta";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { folderLabel, triggerSummary } from "./lib/automation-format";
  import {
    AUTOMATION_TEMPLATES,
    draftAutomationPrompt,
    type AutomationTemplate,
  } from "./lib/automation-templates";
  import { runnableAutomationAgent } from "./lib/automation-agent";

  interface Props {
    projectPath: string;
    onOpen: (a: Automation) => void;
    onCreateBlank: () => void;
  }
  let { projectPath, onOpen, onCreateBlank }: Props = $props();

  const session = getWorkspaceContext();
  const store = session.automationsStore;
  const agentContext = getAgentContext();

  let description = $state("");
  let seedingId = $state<string | null>(null);

  let draftPrompt = $state<string | null>(null);
  let draftingCwd = $state<string | null>(null);
  let draftingSessionId = $state<string | null>(null);
  let draftingServerId = $state<string | null>(null);
  let automationIdsBeforeDraft = $state(new Set<string>());

  const savedDraft = $derived(
    draftPrompt === null
      ? null
      : (store.items.find(
          (a) =>
            !automationIdsBeforeDraft.has(a.id) &&
            a.createdBy.kind === "agent" &&
            store.hostFor(a.id) === draftingServerId,
        ) ?? null),
  );

  const draftSteps = $derived([
    {
      label: `Creating automation in ${folderLabel(draftingCwd ?? "")}`,
      state: draftingSessionId ? "done" : "active",
    },
    {
      label: "Building the automation",
      state: !draftingSessionId ? "pending" : savedDraft ? "done" : "active",
    },
    {
      label: "Automation saved to this workspace",
      state: savedDraft ? "done" : "pending",
    },
  ] as const);

  async function submitDescription() {
    const text = description.trim();
    if (!text || draftPrompt !== null) return;
    const cwd = projectPath;
    draftPrompt = text;
    draftingCwd = cwd;
    draftingServerId = serverConnections.runOnHostId();
    if (!draftingServerId) {
      toasts.error("Couldn't start a session", { description: "No machine is connected" });
      dismissDraft();
      return;
    }
    automationIdsBeforeDraft = new Set(store.items.map((a) => a.id));
    description = "";
    try {
      draftingSessionId = await session.createAutomationDraftSession(
        draftAutomationPrompt(text, cwd),
        cwd,
        draftingServerId,
      );
    } catch {
      toasts.error("Couldn't start a session for that description");
      description = text;
      dismissDraft();
    }
  }

  function dismissDraft() {
    draftPrompt = null;
    draftingCwd = null;
    draftingSessionId = null;
    draftingServerId = null;
  }

  async function openDraftingSession() {
    if (!draftingSessionId || !draftingCwd) return;
    try {
      const meta = draftingServerId
        ? await readSessionMeta(draftingServerId, draftingSessionId)
        : null;
      if (!meta) throw new Error("Session not found");
      await session.opening.resumeSession({ ...meta, cwd: meta.cwd || draftingCwd });
    } catch {
      toasts.error("Couldn't open that session");
    }
  }

  async function seedTemplate(template: AutomationTemplate) {
    if (seedingId) return;
    const serverId = serverConnections.runOnHostId();
    if (!serverId) {
      toasts.error("Couldn't create that automation", { description: "No machine is connected" });
      return;
    }
    seedingId = template.id;
    const agentProvider = runnableAutomationAgent(
      agentContext.agents,
      template.agentProvider,
    );
    const modelId =
      agentProvider === template.agentProvider ? (template.modelId ?? null) : null;
    try {
      const created = await store.create(
        serverId,
        template.name,
        {
          prompt: template.prompt,
          agentProvider,
          modelId,
          reasoningEffort: "medium",
          cwd: template.runsInWorkspace ? NEW_CHAT_DIRECTORY : projectPath,
        },
        template.trigger,
        false,
      );
      onOpen(created);
    } catch {
      toasts.error("Couldn't create that automation");
    } finally {
      seedingId = null;
    }
  }
</script>

<div class="flex flex-col">
  <div class="flex h-[30px] items-center gap-2.5 px-1.5">
    <span class="text-xs font-normal text-muted-foreground uppercase"
      >Describe it, or start from a template</span
    >
    <span class="h-px flex-1 bg-[var(--hairline)]" aria-hidden="true"></span>
  </div>

  {#if draftPrompt !== null}
    <div
      class="mt-2 rounded-2xl bg-card shadow-[inset_0_0_0_.5px_var(--hairline-strong)]"
    >
      <div class="flex items-start gap-[11px] pt-3.5 pr-2 pb-3 pl-3">
        <span
          class="grid size-6 shrink-0 place-items-center rounded-full bg-[color-mix(in_oklch,var(--running)_13%,transparent)] text-[var(--running)]"
          aria-hidden="true"
        >
          {#if savedDraft}
            <CheckIcon size={12} weight="bold" />
          {:else}
            <CircleNotchIcon
              size={12}
              weight="bold"
              class="animate-spin [animation-duration:0.9s]"
            />
          {/if}
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-[5px] pt-px">
          <span class="flex flex-wrap items-center gap-2.5">
            <span class="font-medium">
              {savedDraft
                ? "Automation drafted in a session"
                : "Creating this automation in a session…"}
            </span>
            {#if draftingSessionId}
              <button
                type="button"
                class="cursor-pointer border-0 bg-transparent p-0 text-muted-foreground opacity-80 transition-colors duration-150 hover:text-foreground"
                onclick={() => void openDraftingSession()}
                title="Open the drafting session"
                >{draftingSessionId.slice(0, 8)}</button
              >
            {/if}
          </span>
          <span
            class="block max-w-[70ch] leading-[1.6] text-pretty text-muted-foreground"
            >“{draftPrompt}”</span
          >
        </span>
        <span class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            class="flex h-7 cursor-pointer items-center gap-[7px] rounded-lg border-0 bg-primary px-3 font-medium text-primary-foreground shadow-[0_1px_2px_rgba(24,20,16,.14)] transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--primary)_90%,black)] disabled:pointer-events-none disabled:opacity-45"
            onclick={() => {
              if (savedDraft) onOpen(savedDraft);
              else void openDraftingSession();
            }}
            disabled={!draftingSessionId && !savedDraft}
          >
            {savedDraft ? "Go to automation" : "Go to session"}
            <ArrowRightIcon size={14} weight="bold" />
          </button>
          <button
            type="button"
            class="grid size-[26px] cursor-pointer place-items-center rounded-full border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-2)] hover:text-foreground"
            onclick={dismissDraft}
            aria-label="Dismiss"
            title="Dismiss"
          >
            <XIcon size={14} />
          </button>
        </span>
      </div>
      <div
        class="flex flex-col gap-2 border-t border-[var(--hairline)] pt-[11px] pr-3.5 pb-3 pl-12"
      >
        {#each draftSteps as step (step.label)}
          {#if step.state === "done"}
            <span
              class="flex items-center gap-[9px] text-[color-mix(in_oklch,var(--foreground)_78%,var(--muted-foreground))]"
            >
              <span
                class="grid size-3.5 shrink-0 place-items-center rounded-full bg-[color-mix(in_oklch,var(--success)_20%,transparent)] text-[var(--success)]"
                aria-hidden="true"
              >
                <CheckIcon size={9} weight="bold" />
              </span>
              {step.label}
            </span>
          {:else if step.state === "active"}
            <span class="flex items-center gap-[9px] font-medium">
              <span
                class="grid size-3.5 shrink-0 place-items-center text-[var(--running)]"
                aria-hidden="true"
              >
                <CircleNotchIcon
                  size={11}
                  weight="bold"
                  class="animate-spin [animation-duration:0.9s]"
                />
              </span>
              {step.label}
            </span>
          {:else}
            <span
              class="flex items-center gap-[9px] text-[color-mix(in_oklch,var(--muted-foreground)_62%,transparent)]"
            >
              <span class="grid size-3.5 shrink-0 place-items-center" aria-hidden="true">
                <span class="size-[5px] rounded-full bg-[var(--idle)]"></span>
              </span>
              {step.label}
            </span>
          {/if}
        {/each}
        {#if savedDraft}
          <span class="mt-0.5 leading-[1.6] text-pretty text-muted-foreground">
            Saved as <span class="font-medium text-foreground">{savedDraft.name}</span>
            · {triggerSummary(savedDraft.trigger)}. Open it to review the
            instructions before it runs.
          </span>
        {/if}
      </div>
    </div>
  {:else}
    <div
      class="mt-2 flex h-11 w-full items-center gap-2.5 rounded-2xl bg-card pr-1.5 pl-3 shadow-[inset_0_0_0_.5px_var(--hairline-strong)] transition-shadow duration-150 focus-within:shadow-[inset_0_0_0_.5px_color-mix(in_oklch,var(--primary)_45%,transparent)] pointer-coarse:h-[46px]"
    >
      <PencilSimpleIcon size={14} class="shrink-0 text-[var(--primary)]" />
      <div class="flex min-w-0 flex-1 items-center gap-1">
        <div class="min-w-0 flex-1">
          <Input
            type="text"
            bind:value={description}
            mic
            onkeydown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitDescription();
              }
            }}
            placeholder="Describe the automation…"
            aria-label="Describe the automation"
            bare
            class="h-full min-w-0 flex-1 pr-8 caret-[var(--primary)] outline-none placeholder:text-muted-foreground"
          />
        </div>
        <button
          type="button"
          class="flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-primary px-3 font-medium text-primary-foreground shadow-[0_1px_2px_rgba(24,20,16,.14)] transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--primary)_90%,black)] disabled:pointer-events-none disabled:opacity-45 pointer-coarse:tap-area "
          onclick={submitDescription}
          disabled={!description.trim()}
        >
          Create<span class="opacity-80">↵</span>
        </button>
      </div>
    </div>
  {/if}

  <div class="mt-[18px] flex flex-col border-t border-[var(--hairline)]">
    {#each AUTOMATION_TEMPLATES as template, i (template.id)}
      <button
        type="button"
        class="group flex cursor-pointer items-center gap-4 rounded-lg border-x-0 border-t-0 border-b border-[var(--hairline)] bg-transparent px-2.5 py-[13px] text-left transition-colors duration-150 hover:bg-[var(--wash-1)] disabled:cursor-wait disabled:opacity-60"
        onclick={() => seedTemplate(template)}
        disabled={seedingId !== null}
      >
        <span
          class="w-5 shrink-0 text-right tabular-nums text-muted-foreground opacity-55"
          >{String(i + 1).padStart(2, "0")}</span
        >
        <span
          class="w-[236px] shrink-0 text-workspace-chrome font-normal text-pretty @max-[56rem]:w-auto"
          >{template.name}</span
        >
        <span
          class="min-w-0 flex-1 leading-[1.55] text-pretty text-muted-foreground @max-[56rem]:hidden"
          >{template.description}</span
        >
        <span
          class="relative flex h-6 w-[150px] shrink-0 items-center justify-end @max-[56rem]:hidden"
        >
          <span
            class="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground opacity-80 transition-opacity duration-150 group-hover:opacity-0"
          >
            {#if template.trigger.type === "manual"}
              <PlayIcon size={14} weight="fill" class="shrink-0" />
            {:else}
              <ClockIcon size={14} class="shrink-0" />
            {/if}
            {triggerSummary(template.trigger)}
          </span>
          <span
            class="absolute inset-y-0 right-0 flex items-center gap-1.5 rounded-lg px-2.5 text-muted-foreground opacity-0 shadow-[0_0_0_.5px_var(--hairline-strong)] transition-opacity duration-150 group-hover:opacity-100"
            aria-hidden="true"
          >
            Use
            <ArrowRightIcon size={14} weight="bold" />
          </span>
        </span>
      </button>
    {/each}
  </div>

  <div class="flex items-center gap-3 px-2.5 pt-3.5">
    <span class="flex min-w-0 flex-1 flex-col gap-[3px]">
      <span class="text-workspace-chrome font-normal"
        >Start from scratch</span
      >
      <span class="text-muted-foreground"
        >Write your own instructions and pick when they run.</span
      >
    </span>
    <Button
      class="cursor-pointer gap-[7px] border-0 px-[13px] text-workspace-chrome shadow-[0_1px_2px_rgba(24,20,16,.14)] hover:bg-[color:color-mix(in_oklab,var(--primary)_90%,black)]"
      onclick={onCreateBlank}
    >
      <PlusIcon size={16} weight="bold" />
      New automation
      <span class="text-xs opacity-80 @max-[30rem]/pane:hidden"
        >{comboHint("automations.new")}</span
      >
    </Button>
  </div>
</div>
