<script lang="ts">
  import { tick, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import {
    Check as CheckIcon,
    Ellipsis as MenuIcon,
    Plus as PlusIcon,
    Trash2 as DeleteIcon,
  } from "@lucide/svelte";
  import { hasProjectSetup } from "@solus/contracts/shared-projects";
  import { accountStore, getSettingsContext } from "../../contexts";
  import { canDeleteProject, isOnYourHosts, type BoardsQuestion, type ProjectItem } from "../../contexts/projects/project-items";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import type { ShareChoice } from "../../contexts/projects/project-drafts";
  import { PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import { unsavedText } from "../code-editor/lib/unsaved-drafts.svelte";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Input } from "../ui/input";
  import { SUB_PAGE_CHIP, SubPageCrumbLine } from "../ui/list-page";
  import ProjectBadge from "../projects/ProjectBadge.svelte";
  import ProjectFolders from "./ProjectFolders.svelte";
  import ProjectIssueSources from "./ProjectIssueSources.svelte";
  import ProjectMcpServers from "./ProjectMcpServers.svelte";
  import ProjectNextSteps from "./ProjectNextSteps.svelte";
  import ProjectQuestionDialog from "./ProjectQuestionDialog.svelte";
  import ProjectSetupText from "./ProjectSetupText.svelte";
  import ProjectSharedWith from "./ProjectSharedWith.svelte";
  import ShareProjectDialog from "./ShareProjectDialog.svelte";
  import { ProjectSetupSaves } from "./lib/project-setup-saves.svelte";
  import { projectMetaLine, readOnlyReason, setupDraftKey, type SetupTextPart } from "./lib/project-view";

  interface Props {
    item: ProjectItem;
    onPrevious: (() => void) | null;
    onNext: (() => void) | null;
    onOpen: (projectId: string) => void;
    onClose: () => void;
    onDeleted: () => void;
  }
  let { item, onPrevious, onNext, onOpen, onClose, onDeleted }: Props = $props();

  const settings = getSettingsContext();
  const isPinned = $derived(settings.pinnedProjectIds.includes(item.id));
  const isOnHosts = $derived(isOnYourHosts(item));
  const isInPicker = $derived(isOnHosts || isPinned);
  const teamName = $derived(projectsStore.teamName(item.teamId));
  const metaLine = $derived(projectMetaLine(item, teamName, Date.now()));
  const reason = $derived(readOnlyReason(item, teamName));
  const saves = new ProjectSetupSaves(untrack(() => item.id));
  const textParts: SetupTextPart[] = ["instructions", "setupScript"];
  const openParts = new SvelteSet<SetupTextPart>(untrack(() => textParts.filter((part) => hasText(part) || unsavedText.draftOf(setupDraftKey(item.id, part)) !== undefined)));
  const shownParts = $derived(textParts.filter((part) => hasText(part) || (item.canEdit && openParts.has(part))));
  const nextParts = $derived(textParts.filter((part) => !shownParts.includes(part)));
  const hasNextSteps = $derived(
    item.canEdit && (nextParts.length > 0 || item.setup.mcpServers.length === 0 || item.setup.taskSources.length === 0),
  );
  let startedPart = $state<SetupTextPart | null>(null);
  let pageEl = $state<HTMLElement | null>(null);
  let nextSteps = $state<ProjectNextSteps | null>(null);
  let nameDraft = $state<string | null>(null);
  let descriptionDraft = $state<string | null>(null);
  let problem = $state<string | null>(null);
  let boardsQuestion = $state<BoardsQuestion>(null);
  let isAskingRemove = $state(false);
  let shareChoice = $state<ShareChoice | null>(null);

  function hasText(part: SetupTextPart): boolean {
    return item.setup[part].trim() !== "";
  }

  function startText(part: SetupTextPart) {
    startedPart = part;
    openParts.add(part);
  }

  async function dismissText(part: SetupTextPart) {
    openParts.delete(part);
    await tick();
    nextSteps?.focusText(part);
  }

  async function focusPage() {
    await tick();
    pageEl?.focus();
  }

  async function saveText(change: { name?: string; description?: string }) {
    problem = null;
    try {
      const answer = await projectsStore.save(item, change);
      if (answer.kind === "conflict") problem = answer.text;
    } catch (error) {
      problem = error instanceof Error ? error.message : "Solus could not save the change.";
    }
  }

  function saveName() {
    const name = nameDraft?.trim();
    nameDraft = null;
    if (name && name !== item.name) void saveText({ name });
  }

  function saveDescription() {
    const description = descriptionDraft;
    descriptionDraft = null;
    if (description !== null && description.trim() !== item.description) void saveText({ description: description.trim() });
  }

  function revertOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    nameDraft = null;
    descriptionDraft = null;
    if (event.target instanceof HTMLElement) event.target.blur();
  }

  function togglePicker() {
    if (!isInPicker) boardsQuestion = projectsStore.setPinned(settings, item, true);
    else if (!isOnHosts) boardsQuestion = projectsStore.setPinned(settings, item, false);
    else if (item.folder) void removeFromPicker();
    else isAskingRemove = true;
  }

  async function removeFromPicker() {
    problem = null;
    try {
      boardsQuestion = await projectsStore.removeFromPicker(settings, item);
      if (!item.isShared && !boardsQuestion) onDeleted();
    } catch (error) {
      problem = error instanceof Error ? error.message : "Solus could not remove the project from your picker.";
    }
  }

  function answerBoards(isYes: boolean) {
    const question = boardsQuestion;
    boardsQuestion = null;
    if (!isYes) return;
    if (question === "add") projectsStore.loadBoards(settings, item);
    else if (question === "remove") projectsStore.dropBoards(settings, item);
  }

  function deleteProject() {
    projectsStore.deleteWithUndo(settings, item);
    onDeleted();
  }
</script>

{#snippet actions()}
  <button
    type="button"
    class="{SUB_PAGE_CHIP} cursor-pointer transition-colors hover:bg-[var(--wash-1)] hover:text-foreground aria-pressed:text-foreground"
    aria-pressed={isInPicker}
    title={isInPicker ? "Remove this project from your picker" : "Add this project to your picker"}
    onclick={togglePicker}
  >
    {#if isInPicker}<CheckIcon size={14} aria-hidden="true" />{:else}<PlusIcon size={14} aria-hidden="true" />{/if}
    <span class="@max-[30rem]/pane:hidden">{isInPicker ? "In your picker" : "Add to your picker"}</span>
  </button>
{/snippet}

{#snippet tools()}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button {...props} variant="ghost" size="icon-sm" class={PAGE_PILL_ICON_BTN} title="More actions" aria-label="More actions">
          <MenuIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(15rem,calc(100vw-2rem))]">
      <DropdownMenu.Item variant="destructive" onSelect={deleteProject}>
        <DeleteIcon size={16} aria-hidden="true" />
        Delete project
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

<div bind:this={pageEl} tabindex="-1" class="@container flex h-full min-h-0 min-w-0 flex-1 flex-col outline-none" role="dialog" aria-label="Project">
  <SubPageCrumbLine
    page="projects"
    onOpenPage={onClose}
    leaf={item.name}
    {actions}
    tools={canDeleteProject(item) ? tools : undefined}
    stepper={{ onPrevious, onNext, itemLabel: "project" }}
    {onClose}
    divided={false}
  />

  <div class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
    <div class="mx-auto grid w-full max-w-[76rem] grid-cols-[minmax(0,1fr)_minmax(0,21rem)] gap-x-14 gap-y-9 px-12 pt-8 pb-14 @max-[54rem]:max-w-[44rem] @max-[54rem]:grid-cols-1 @max-[54rem]:px-6 @max-[30rem]:px-4">
      <div class="flex min-w-0 flex-col gap-8">
        <header class="flex items-start gap-4">
          <span class="mt-0.5 inline-flex size-12 shrink-0 @max-[30rem]:size-10"><ProjectBadge source={item} /></span>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            {#if item.canEdit}
              <Input
                bind:value={() => nameDraft ?? item.name, (next) => (nameDraft = next)}
                class="h-auto border-transparent bg-transparent px-1 -mx-1 text-[length:calc(var(--text-workspace-chrome)+12px)] leading-8 font-semibold tracking-[-0.01em] text-foreground shadow-none hover:border-border focus-visible:border-ring dark:bg-transparent"
                aria-label="Project name"
                maxlength={200}
                submitOn="enter"
                onSubmit={saveName}
                onblur={saveName}
                onkeydown={revertOnEscape}
              />
              <Input
                bind:value={() => descriptionDraft ?? item.description, (next) => (descriptionDraft = next)}
                class="h-auto border-transparent bg-transparent px-1 -mx-1 text-[length:calc(var(--text-workspace-chrome)+1px)] text-(--solus-text-secondary) shadow-none hover:border-border focus-visible:border-ring dark:bg-transparent"
                placeholder="Add a description"
                aria-label="Description"
                maxlength={2000}
                submitOn="enter"
                onSubmit={saveDescription}
                onblur={saveDescription}
                onkeydown={revertOnEscape}
              />
            {:else}
              <h1 class="m-0 text-[length:calc(var(--text-workspace-chrome)+12px)] leading-8 font-semibold tracking-[-0.01em] text-foreground">{item.name}</h1>
              {#if item.description}<p class="m-0 text-[length:calc(var(--text-workspace-chrome)+1px)] text-(--solus-text-secondary)">{item.description}</p>{/if}
            {/if}
            {#if metaLine}<p class="m-0 pt-0.5 text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground">{metaLine}</p>{/if}
            {#if item.isShared && !item.sharedProject}
              <p class="m-0 text-chrome-dense text-muted-foreground">
                {accountStore.isSignedIn
                  ? `Solus cannot read this project from your organization now. Its folders on ${projectsStore.hostNameHere} stay.`
                  : `Sign in to read this shared project. Its folders on ${projectsStore.hostNameHere} stay.`}
              </p>
            {/if}
            {#if problem}<p class="m-0 text-chrome-dense text-destructive" role="alert">{problem}</p>{/if}
          </div>
        </header>

        {#each shownParts as part (part)}
          <ProjectSetupText {item} {saves} {part} readOnlyReason={reason} autofocus={startedPart === part} onDismiss={() => void dismissText(part)} />
        {/each}
        {#if item.sharedProject && !item.canEdit && !hasProjectSetup(item.setup)}
          <p class="m-0 text-workspace-chrome text-pretty text-muted-foreground">This project has no shared setup yet. {reason}.</p>
        {/if}
      </div>

      <aside class="flex min-w-0 flex-col gap-6" aria-label="Properties">
        {#if accountStore.isSignedIn}
          <ProjectSharedWith {item} onShare={(choice) => (shareChoice = choice)} />
        {/if}
        <ProjectFolders {item} />
        {#if item.setup.mcpServers.length > 0}<ProjectMcpServers {item} {saves} />{/if}
        {#if item.setup.taskSources.length > 0}<ProjectIssueSources {item} {saves} />{/if}
      </aside>

      {#if hasNextSteps}
        <div class="col-span-full min-w-0">
          <ProjectNextSteps bind:this={nextSteps} {item} {saves} textParts={nextParts} onStartText={startText} onAdded={() => void focusPage()} />
        </div>
      {/if}
    </div>
  </div>
</div>

{#if boardsQuestion === "add"}
  <ProjectQuestionDialog
    title="Load the issue sources of this project?"
    text="This project names {item.setup.taskSources.length === 1 ? 'one issue source' : `${item.setup.taskSources.length} issue sources`}. Solus adds {item.setup.taskSources.length === 1 ? 'it' : 'them'} to yours. You read them with your own account."
    yesLabel="Load the sources"
    noLabel="Not now"
    onAnswer={answerBoards}
  />
{:else if boardsQuestion === "remove"}
  <ProjectQuestionDialog
    title="Remove the issue sources of this project too?"
    text="You have the issue sources of this project. Solus can remove them. A source that a different project in your picker names stays."
    yesLabel="Remove the sources"
    noLabel="Keep the sources"
    onAnswer={answerBoards}
  />
{/if}

{#if isAskingRemove}
  <ProjectQuestionDialog
    title="Remove {item.name} from your picker?"
    text={item.isShared
      ? "Solus forgets which folders on your computers hold this project. The project stays for the people it is shared with, and the folders stay on disk."
      : "The project goes away. Its folders stay on disk."}
    yesLabel="Remove"
    noLabel="Cancel"
    isDestructive
    onAnswer={(isYes) => { isAskingRemove = false; if (isYes) void removeFromPicker(); }}
  />
{/if}

{#if shareChoice}
  <ShareProjectDialog {item} choice={shareChoice} onClose={() => (shareChoice = null)} onShared={(projectId) => { shareChoice = null; onOpen(projectId); }} />
{/if}
