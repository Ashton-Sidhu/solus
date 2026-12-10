<script lang="ts">
  import { tick } from "svelte";
  import { Package, PenLine, Plus, Trash2 } from "@lucide/svelte";
  import { agentProfileKeyOf, type AgentProfileKey } from "@solus/contracts/agent-profile";
  import type { RemoteSkill } from "@solus/contracts/types";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { agentProfileLocalStore, hosts } from "../../../contexts";
  import { requestInputFocus } from "../../../lib/inputFocus";
  import { Button } from "../../ui/button";
  import SettingsSection from "../SettingsSection.svelte";
  import SkillAddFlow from "../skill-add/SkillAddFlow.svelte";
  import { SkillAddFlow as SkillAddFlowState } from "../skill-add/skill-add-flow.svelte";
  import ProfileEntryRow from "./ProfileEntryRow.svelte";
  import ShowMoreRow from "../ShowMoreRow.svelte";
  import { providerLabel, skillEntryOf, type AgentProfileSections } from "./lib/agent-profile-entries";
  import { pageOf } from "../lib/list-page";

  interface Props {
    registrySkills: AgentProfileSections["registrySkills"];
    writtenSkills: AgentProfileSections["writtenSkills"];
    searchHostId: string | null;
  }

  let { registrySkills, writtenSkills, searchHostId }: Props = $props();

  const flow = new SkillAddFlowState();
  let isAdding = $state(false);
  let addFlowEl = $state<{ focus(): void } | null>(null);
  const canReadSources = $derived(searchHostId ? hosts.get(searchHostId).capabilityRecord?.skillsFromSource === true : false);
  const canPreview = $derived(searchHostId ? hosts.get(searchHostId).capabilityRecord?.skillsPreview === true : false);
  const inProfile = $derived(new Set([...registrySkills, ...writtenSkills].map((skill) => skill.name)));
  const skillCount = $derived(registrySkills.length + writtenSkills.length);
  let expanded = $state(false);
  const page = $derived(pageOf([...registrySkills.map((skill) => ({ kind: "registry" as const, skill })), ...writtenSkills.map((skill) => ({ kind: "written" as const, skill }))], expanded));

  async function openAdd() {
    isAdding = true;
    await tick();
    addFlowEl?.focus();
  }

  function closeAdd() {
    isAdding = false;
    flow.reset();
    requestInputFocus();
  }

  async function addOne(skill: RemoteSkill): Promise<string | null> {
    const entry = skillEntryOf(skill);
    if (!entry) return "This skill cannot be added to a profile.";
    agentProfileLocalStore.setEntry(entry);
    return null;
  }

  function remove(...keys: AgentProfileKey[]) {
    agentProfileLocalStore.removeKey(...keys);
    requestInputFocus();
  }

  function toggleExpanded() {
    expanded = !expanded;
    requestInputFocus();
  }
</script>

{#snippet tile(kind: "registry" | "written")}
  <span class="grid size-8 shrink-0 place-items-center rounded-lg border border-border/50 bg-muted text-(--solus-text-secondary)" aria-hidden="true">
    {#if kind === "registry"}<Package size={15} />{:else}<PenLine size={15} />{/if}
  </span>
{/snippet}

{#snippet removeButton(name: string, keys: AgentProfileKey[])}
  <Button variant="ghost" size="icon-sm" class="text-muted-foreground hover:text-destructive pointer-coarse:tap-area" onclick={() => remove(...keys)} aria-label="Remove {name}" title="Remove">
    <Trash2 size={14} />
  </Button>
{/snippet}

{#if isAdding}
  <SkillAddFlow bind:this={addFlowEl} {flow} serverId={searchHostId} api={searchHostId ? serverConnections.apiFor(searchHostId) : null}
    hostLabel={searchHostId ? hosts.get(searchHostId).name ?? "this host" : "this host"} {canReadSources} {canPreview} verb="Add" audience="Your profile"
    description={searchHostId ? "From skills.sh, a GitHub repository, or a website. Each host installs it for you." : "Connect a host to search skills.sh or read a source."}
    tokenAllowed={false} isPresent={(skill) => inProfile.has(skill.name)} present={[]} installOne={addOne}
    doneNote="Each host installs them when it next applies your profile." onclose={closeAdd} />
{:else}
  <SettingsSection label={skillCount > 0 ? `Skills · ${skillCount}` : "Skills"} description="On every host your profile reaches.">
    {#snippet action()}
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void openAdd()}><Plus size={14} />Add skill</Button>
    {/snippet}
    {#if skillCount === 0}
      <div class="flex flex-col items-center gap-1 p-8 text-center">
        <p class="text-workspace-chrome text-foreground">No skills in your profile yet</p>
        <p class="text-chrome-dense text-muted-foreground">Add one from skills.sh, GitHub, or a website. It is installed on every host you work on.</p>
      </div>
    {/if}
    {#each page.rows as row (row.skill.name)}
      {#if row.kind === "registry"}
        {@const skill = row.skill}
        <ProfileEntryRow label={skill.name} detail={skill.source} testId="agent-profile-registry-skill">
          {#snippet mark()}{@render tile("registry")}{/snippet}
          {#snippet action()}{@render removeButton(skill.name, [agentProfileKeyOf(skill)])}{/snippet}
        </ProfileEntryRow>
      {:else}
        {@const skill = row.skill}
        <ProfileEntryRow
          label={skill.name}
          detail="Hand-written · {skill.fileCount} {skill.fileCount === 1 ? 'file' : 'files'} · {skill.providers.map(providerLabel).join(', ')}"
          testId="agent-profile-written-skill"
        >
          {#snippet mark()}{@render tile("written")}{/snippet}
          {#snippet action()}{@render removeButton(skill.name, skill.keys)}{/snippet}
        </ProfileEntryRow>
      {/if}
    {/each}
    <ShowMoreRow hiddenCount={page.hiddenCount} {expanded} noun="skills" onToggle={toggleExpanded} />
  </SettingsSection>
{/if}
