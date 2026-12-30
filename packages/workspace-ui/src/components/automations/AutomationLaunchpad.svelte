<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import {
    ArrowUp, BookOpen, ChartNoAxesColumn, ChevronDown, ChevronRight,
    FilePlus2, FilePenLine, FlaskConical, Folder, LoaderCircle, MonitorCheck,
    Network, Package, X,
  } from "@lucide/svelte";
  import { NEW_CHAT_DIRECTORY, isChat } from "@solus/contracts/chat";
  import { agentForProject } from "@solus/contracts/provider-instance-models";
  import type { Automation } from "@solus/contracts/types";
  import {
    AUTOMATION_TEMPLATES, automationTemplateAction, draftAutomationPrompt, type AutomationTemplate,
  } from "@solus/client-core/automation-templates";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { readSessionMeta } from "@solus/client-core/session-meta";
  import { getAgentContext, getWorkspaceContext, hosts, runtime, serversStore } from "../../contexts";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import { runHost } from "../../contexts/workspace/run-location";
  import { useKeybinding, useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { projectDirLabel } from "../../lib/paths";
  import { toasts } from "../../lib/toasts";
  import { Textarea } from "../ui/textarea";
  import { SubPageCrumbLine } from "../ui/list-page";
  import HostCombobox from "../servers/HostCombobox.svelte";
  import { hostOptionOf } from "../servers/lib/host-options";
  import DirectoryPicker from "../pickers/DirectoryPicker.svelte";
  import AutomationBuilder from "./AutomationBuilder.svelte";

  let { originServerId, inline = false, onOpen, onClose }: {
    originServerId?: string;
    inline?: boolean;
    onOpen: (automation: Automation) => void;
    onClose: () => void;
  } = $props();

  const icons = {
    book: BookOpen, notes: FilePenLine, report: ChartNoAxesColumn, diagram: Network,
    tests: FlaskConical, package: Package, computer: MonitorCheck,
  };
  const session = getWorkspaceContext();
  const agentContext = getAgentContext();
  const store = session.automationsStore;
  const scope = untrack(() => session.projectPageScope);
  const checkout = scope.kind === "project" ? scope.checkout : null;
  const initialHost = untrack(() => {
    const id = originServerId || checkout?.serverId || runHost(session.activeRun) || serverConnections.runOnHostId();
    return id ? serverConnections.resolveId(id) : null;
  });
  let serverId = $state(initialHost);
  let cwd = $state(untrack(() => {
    if (scope.kind === "project" && scope.key === NEW_CHAT_DIRECTORY) return NEW_CHAT_DIRECTORY;
    if (checkout && serverConnections.resolveId(checkout.serverId) === initialHost) return checkout.projectRoot;
    if (initialHost && initialHost !== serverConnections.resolveId(runHost(session.activeRun ?? session.defaultRunConfig))) return NEW_CHAT_DIRECTORY;
    return session.galleryProjectPath;
  }));
  const machines = $derived(serversStore.executionServers.filter(host => host.readiness === "ready" && hosts.get(host.id)?.supports("automations")));
  const machine = $derived(machines.find(host => host.id === serverId));
  let description = $state("");
  let blank = $state(false);
  let pickerOpen = $state(false);
  let input = $state<HTMLTextAreaElement | null>(null);
  let pending = $state<string | null>(null);
  let draftSessionId = $state<string | null>(null);
  const savedDraft = $derived(draftSessionId && serverId && store.itemsForHost(serverId).find(a =>
    a.createdBy.kind === "agent" && a.createdBy.sessionId === draftSessionId,
  ));
  let disposed = false;
  onDestroy(() => { disposed = true; });

  useScope("automations", { active: () => inline && !blank });
  useKeybinding("automations.close", () => onClose(), {
    enabled: () => inline && !blank && !pickerOpen,
  });

  function focusDescription() {
    void tick().then(() => input?.focus({ preventScroll: true }));
  }

  async function submitDescription() {
    const prompt = description.trim();
    if (!prompt || pending || !machine || draftSessionId) return;
    pending = "draft";
    try {
      draftSessionId = await session.createAutomationDraftSession(
        draftAutomationPrompt(prompt, cwd), cwd, machine.id,
      );
    } catch (error) {
      toasts.error("Could not start the drafting session", { description: String(error) });
      focusDescription();
    } finally {
      pending = null;
    }
  }

  async function openDraftingSession() {
    if (!draftSessionId || !serverId) return;
    try {
      const meta = await readSessionMeta(serverId, draftSessionId);
      if (disposed) return;
      if (!meta) throw new Error("Session not found");
      await session.opening.resumeSession({ ...meta, cwd: meta.cwd || cwd });
    } catch {
      toasts.error("Could not open the drafting session");
    }
  }

  async function seedTemplate(template: AutomationTemplate) {
    if (pending || !machine) return;
    pending = template.id;
    const host = hosts.get(machine.id);
    try {
      const agents = host.machineInfo?.agents.map(agent => agentForProject(agent, cwd)) ?? agentContext.agents;
      const action = automationTemplateAction(template, cwd, agents);
      const created = await store.create(machine.id, template.name, action, template.trigger, false);
      if (!disposed && store.visibleItems.some(item => item.id === created.id)) onOpen(created);
    } catch (error) {
      toasts.error("Could not create the automation", { description: String(error) });
    } finally {
      pending = null;
    }
  }
</script>

{#if blank}
  <AutomationBuilder automation={null} originServerId={serverId ?? undefined} originCwd={cwd} {inline} {onClose} onDone={onClose} />
{:else}
  <div class="@container flex h-full min-h-0 flex-1 flex-col bg-background text-workspace-chrome text-foreground">
    <SubPageCrumbLine page="automations" onOpenPage={onClose} leaf="New automation" divided={false} />
    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div class="mx-auto flex w-full max-w-[44rem] flex-col px-5 pt-2 pb-9">
        <div class="flex min-h-[69px] flex-wrap items-center justify-between gap-2 py-3">
          <h1 class="text-[23px] leading-[31px] font-semibold tracking-[-0.025em] @max-[27rem]:text-[19px]">What should the agent do?</h1>
          <button
            type="button"
            class="flex h-[31px] cursor-pointer items-center gap-1.5 rounded-lg bg-card px-2.5 font-medium shadow-[shadow:var(--elev-ring)] hover:bg-[var(--wash-2)] disabled:opacity-50"
            disabled={!!pending}
            onclick={() => (blank = true)}
          >
            <FilePlus2 size={15} /> Set up manually
          </button>
        </div>
        <div class="flex min-h-[118px] flex-col justify-between gap-2 rounded-2xl bg-card px-3.5 pt-4 pb-3 shadow-[0_0_0_0.5px_var(--hairline-strongest),0_3px_10px_var(--wash-1)] focus-within:ring-1 focus-within:ring-foreground/20">
          {#if draftSessionId}
            <div role="status" class="flex items-start justify-between gap-2">
              <div class="flex min-w-0 flex-col gap-1">
                <span class="font-medium">{savedDraft ? savedDraft.name : "Drafting session started"}</span>
                <span class="line-clamp-3 text-(--solus-text-secondary)">{description}</span>
              </div>
              <button type="button" class="cursor-pointer rounded-md p-1 hover:bg-[var(--wash-3)]"
                aria-label="Dismiss draft status" onclick={() => { draftSessionId = null; description = ""; focusDescription(); }}>
                <X size={16} />
              </button>
            </div>
            <div class="flex flex-wrap items-center justify-end gap-3">
              <button type="button" class="cursor-pointer hover:underline" onclick={openDraftingSession}>Open session</button>
              {#if savedDraft}
                {@const automation = savedDraft}
                <button type="button" class="cursor-pointer rounded-lg bg-foreground px-3 py-1.5 text-background" onclick={() => onOpen(automation)}>Open automation</button>
              {/if}
            </div>
          {:else}
            <Textarea
              bind:ref={input}
              bind:value={description}
              autofocus={!runtime.shouldSuppressFocus}
              mic
              disabled={!!pending}
              aria-label="Describe what to automate and when"
              placeholder="Every morning, summarize overnight build failures…"
              submitOn="enter"
              onSubmit={submitDescription}
              class="max-h-52 min-h-[51px] rounded-none bg-transparent p-0 text-[15px] leading-[21px]! shadow-none placeholder:text-[15px]! focus-visible:ring-0"
            />
            <div class="flex flex-wrap items-center gap-1">
              <button
                type="button" title={cwd} aria-label="Choose automation project" disabled={!!pending || !machine}
                class="-ml-1 flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-1 py-1.5 text-(--solus-text-secondary) hover:bg-[var(--wash-2)]"
                onclick={() => (pickerOpen = true)}
              >
                <Folder size={16} class="shrink-0" /><span class="max-w-40 truncate">{projectDirLabel(cwd)}</span><ChevronDown size={13} />
              </button>
              {#if machines.length > 1 || !machine}
                <HostCombobox
                  label="Choose machine"
                  align="start"
                  options={hostDisplay.rows(machines, (host) => host.id).map((host) => hostOptionOf(host, serversStore))}
                  selected={machine ? [machine.id] : []}
                  canPin
                  onSelect={(id) => { if (serverId !== id) cwd = NEW_CHAT_DIRECTORY; serverId = id; }}
                >
                  {#snippet trigger({ props })}
                    <button {...props} type="button" disabled={!!pending || !machines.length} aria-label="Choose machine"
                      class="flex max-w-40 cursor-pointer items-center gap-1 overflow-hidden rounded-lg px-1 py-1.5 text-(--solus-text-secondary) hover:bg-[var(--wash-2)]">
                      <span class="truncate">{machine?.label ?? (machines.length ? "Choose machine" : "No machine connected")}</span>
                      <ChevronDown size={13} class="shrink-0" />
                    </button>
                  {/snippet}
                </HostCombobox>
              {/if}
              <button type="button" class="ml-auto flex h-[31px] cursor-pointer items-center gap-2 rounded-lg bg-foreground px-2.5 font-medium text-background disabled:cursor-default disabled:bg-[var(--wash-3)] disabled:text-muted-foreground"
                disabled={!machine || !description.trim() || !!pending} onclick={submitDescription}>
                Draft with agent
                {#if pending === "draft"}<LoaderCircle size={14} class="motion-safe:animate-spin" />{:else}<ArrowUp size={14} />{/if}
              </button>
            </div>
          {/if}
        </div>
        <div class="flex min-h-[67px] flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-5">
          <h2 class="text-[17px] font-semibold tracking-[-0.015em]">Start from a template</h2>
          <span class="text-[13px] text-(--solus-text-secondary)">Creates a paused automation</span>
        </div>
        <div class="-mx-3 flex flex-col">
          {#each AUTOMATION_TEMPLATES as template (template.id)}
            {@const Icon = icons[template.icon]}
            <button type="button"
              class="flex min-h-[67px] cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2 text-left hover:bg-[var(--wash-3)] focus-visible:bg-[var(--wash-3)] disabled:cursor-default disabled:opacity-60"
              disabled={!machine || !!pending} onclick={() => seedTemplate(template)}>
              <span class="grid w-[26px] shrink-0 place-items-center text-(--solus-text-secondary)"><Icon size={20} strokeWidth={1.75} /></span>
              <span class="flex min-w-0 flex-1 flex-col gap-1">
                <span class="flex flex-wrap items-center justify-between gap-x-2">
                  <span class="text-[15px] font-medium">{template.name}</span>
                  <span class="text-[13px] text-(--solus-text-secondary)">{template.schedule}</span>
                </span>
                <span class="text-(--solus-text-secondary)">{template.description}</span>
              </span>
              {#if pending === template.id}<LoaderCircle size={16} class="motion-safe:animate-spin" />{:else}<ChevronRight size={16} class="shrink-0 text-muted-foreground" />{/if}
            </button>
          {/each}
        </div>
      </div>
    </div>
  </div>
  {#if pickerOpen && machine}
    <DirectoryPicker
      bind:open={pickerOpen}
      onClose={() => { pickerOpen = false; focusDescription(); }}
      onSelect={(path) => { cwd = path; pickerOpen = false; focusDescription(); }}
      initialPath={isChat(cwd) ? undefined : cwd}
      title="Choose automation project"
      actionLabel="Use project"
      api={serverConnections.apiFor(machine.id)}
      hostLabel={machine.label}
      serverId={machine.id}
    />
  {/if}
{/if}
