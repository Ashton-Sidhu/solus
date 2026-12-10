<script lang="ts">
  import { untrack } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import { CircleDot as IssuesIcon, Plug as ServerIcon, Terminal as ScriptIcon, TextAlignStart as InstructionsIcon } from "@lucide/svelte";
  import type { ProjectMcpServer } from "@solus/contracts/shared-projects";
  import type { IssueSource } from "@solus/contracts/task-sources";
  import { getSettingsContext } from "../../contexts";
  import { mcpStore } from "../../contexts/mcp";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import TaskSourceAdd from "../tasks/sources/TaskSourceAdd.svelte";
  import ProjectMcpAdd from "./ProjectMcpAdd.svelte";
  import ProjectNextStep from "./ProjectNextStep.svelte";
  import ProjectSection from "./ProjectSection.svelte";
  import { allProjectsServerCount, mcpStepDetail } from "./lib/project-mcp-servers";
  import type { ProjectSetupSaves } from "./lib/project-setup-saves.svelte";
  import type { SetupTextPart } from "./lib/project-view";

  interface Props {
    item: ProjectItem;
    saves: ProjectSetupSaves;
    textParts: SetupTextPart[];
    onStartText: (part: SetupTextPart) => void;
    onAdded: () => void;
  }
  let { item, saves, textParts, onStartText, onAdded }: Props = $props();

  const settings = getSettingsContext();
  const hostId = $derived(projectsStore.serverIdHere);
  const needsServer = $derived(item.setup.mcpServers.length === 0);
  const allProjectsCount = $derived(
    allProjectsServerCount((hostId && mcpStore.integrations.states.get(hostId)?.integrations) || [], item.saved?.id ?? null, item.setup.mcpServers),
  );
  let instructionsStep = $state<HTMLButtonElement | null>(null);
  let scriptStep = $state<HTMLButtonElement | null>(null);
  let problem = $state<string | null>(null);

  $effect(() => {
    const id = hostId;
    if (id && needsServer) return untrack(() => mcpStore.integrations.watch(id));
  });

  export function focusText(part: SetupTextPart) {
    (part === "instructions" ? instructionsStep : scriptStep)?.focus();
  }

  async function addServer(server: ProjectMcpServer): Promise<string | null> {
    const refusal = await saves.addServer(server);
    if (!refusal) onAdded();
    return refusal;
  }

  async function addSource(source: IssueSource) {
    problem = await saves.addSource(source, settings);
    if (!problem) onAdded();
  }
</script>

{#snippet serverStep(triggerProps: HTMLButtonAttributes)}
  <ProjectNextStep {...triggerProps} icon={ServerIcon} name="Add an MCP server" detail={hostId ? mcpStepDetail(allProjectsCount) : "Connect a host to add an MCP server."} />
{/snippet}

{#snippet sourceStep(triggerProps: HTMLButtonAttributes)}
  <ProjectNextStep {...triggerProps} icon={IssuesIcon} name="Connect its issues" detail="Shows its GitHub, Jira, or Linear issues on your Issues page" />
{/snippet}

<ProjectSection label="Make this project easier for agents">
  <ul class="m-0 flex list-none flex-col divide-y divide-(--hairline) p-0">
    {#if textParts.includes("instructions")}
      <li class="py-1">
        <ProjectNextStep bind:element={instructionsStep} icon={InstructionsIcon} name="Write instructions" detail="How to build it, how to test it, and what to leave alone" onclick={() => onStartText("instructions")} />
      </li>
    {/if}
    {#if textParts.includes("setupScript")}
      <li class="py-1">
        <ProjectNextStep bind:element={scriptStep} icon={ScriptIcon} name="Add a setup script" detail="Prepares each new worktree, so agents start with a working build" onclick={() => onStartText("setupScript")} />
      </li>
    {/if}
    {#if item.setup.taskSources.length === 0}
      <li class="py-1"><TaskSourceAdd look="trigger" trigger={sourceStep} heldSources={item.setup.taskSources} onAdd={(source) => void addSource(source)} /></li>
    {/if}
    {#if needsServer}
      <li class="py-1"><ProjectMcpAdd trigger={serverStep} {item} onAdd={addServer} /></li>
    {/if}
  </ul>
  {#if problem}<p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-destructive" role="alert">{problem}</p>{/if}
</ProjectSection>
