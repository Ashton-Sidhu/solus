<script lang="ts">
  import {
    Check as CheckIcon,
    Ellipsis as MenuIcon,
    Plus as PlusIcon,
    RotateCw as RefreshIcon,
    Share2 as ShareIcon,
    Trash2 as DeleteIcon,
  } from "@lucide/svelte";
  import { accountStore, getSettingsContext } from "../../contexts";
  import { isOnYourHosts, projectListStore, type BoardsQuestion, type ProjectItem } from "../../contexts/project-list";
  import { PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Input } from "../ui/input";
  import { SUB_PAGE_CHIP, SubPageCrumbLine } from "../ui/list-page";
  import ProjectFolders from "./ProjectFolders.svelte";
  import ProjectQuestionDialog from "./ProjectQuestionDialog.svelte";
  import ProjectSharedSetup from "./ProjectSharedSetup.svelte";
  import ProjectSharing from "./ProjectSharing.svelte";
  import ShareProjectDialog from "./ShareProjectDialog.svelte";
  import { projectMetaLine } from "./lib/project-view";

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
  const teamName = $derived(projectListStore.teamName(item.teamId));
  const metaLine = $derived(projectMetaLine(item, teamName, Date.now()));
  let nameDraft = $state<string | null>(null);
  let descriptionDraft = $state<string | null>(null);
  let problem = $state<string | null>(null);
  let boardsQuestion = $state<BoardsQuestion>(null);
  let isAskingDelete = $state(false);
  let isAskingRemove = $state(false);
  let isSharing = $state(false);
  let sharingSection = $state<HTMLElement | null>(null);

  async function saveText(change: { name?: string; description?: string }) {
    problem = null;
    try {
      const answer = await projectListStore.save(item, change);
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
    if (!isInPicker) boardsQuestion = projectListStore.setPinned(settings, item, true);
    else if (!isOnHosts) boardsQuestion = projectListStore.setPinned(settings, item, false);
    else if (item.folder) void removeFromPicker();
    else isAskingRemove = true;
  }

  async function removeFromPicker() {
    problem = null;
    try {
      boardsQuestion = await projectListStore.removeFromPicker(settings, item);
      if (!item.isShared && !boardsQuestion) onDeleted();
    } catch (error) {
      problem = error instanceof Error ? error.message : "Solus could not remove the project from your picker.";
    }
  }

  function answerBoards(isYes: boolean) {
    const question = boardsQuestion;
    boardsQuestion = null;
    if (!isYes) return;
    if (question === "add") projectListStore.loadBoards(settings, item);
    else if (question === "remove") projectListStore.dropBoards(settings, item);
  }

  async function answerDelete(isYes: boolean) {
    isAskingDelete = false;
    if (!isYes) return;
    try {
      if (isPinned) projectListStore.setPinned(settings, item, false);
      await projectListStore.delete(item);
      onDeleted();
    } catch (error) {
      problem = error instanceof Error ? error.message : "Solus could not delete the project.";
    }
  }

  function share() {
    if (!item.isShared && projectListStore.canShare) isSharing = true;
    else sharingSection?.scrollIntoView({ block: "start", behavior: "smooth" });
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
  {#if accountStore.isSignedIn}
  <button
    type="button"
    class="{SUB_PAGE_CHIP} cursor-pointer transition-colors hover:bg-[var(--wash-1)] hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
    disabled={!item.isShared && !projectListStore.canShare}
    title={!item.isShared && !projectListStore.canShare ? "Sign in to share this project." : "Share this project"}
    onclick={share}
  >
    <ShareIcon size={14} aria-hidden="true" />
    <span class="@max-[30rem]/pane:hidden">Share</span>
  </button>
  {/if}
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
      <DropdownMenu.Item onSelect={() => void projectListStore.load(true)}>
        <RefreshIcon size={16} aria-hidden="true" />
        Read the shared projects again
      </DropdownMenu.Item>
      {#if !item.folder && (item.canEdit || !item.sharedProject)}
        <DropdownMenu.Separator />
        <DropdownMenu.Item variant="destructive" onSelect={() => (isAskingDelete = true)}>
          <DeleteIcon size={16} aria-hidden="true" />
          Delete project…
        </DropdownMenu.Item>
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

<div class="@container flex h-full min-h-0 min-w-0 flex-1 flex-col" role="dialog" aria-label="Project">
  <SubPageCrumbLine
    page="projects"
    onOpenPage={onClose}
    leaf={item.name}
    {actions}
    {tools}
    stepper={{ onPrevious, onNext, itemLabel: "project" }}
    {onClose}
    divided={false}
  />

  <div class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
    <div class="mx-auto flex w-full max-w-[44rem] flex-col gap-8 px-10 pt-5 pb-12 @max-[42rem]:px-6 @max-[30rem]:px-4">
      <header class="flex flex-col gap-1">
        {#if item.canEdit}
          <Input
            bind:value={() => nameDraft ?? item.name, (next) => (nameDraft = next)}
            class="h-auto border-transparent bg-transparent px-1 -mx-1 text-[length:calc(var(--text-workspace-chrome)+8px)] font-semibold tracking-[-0.015em] shadow-none hover:border-border focus-visible:border-ring dark:bg-transparent"
            aria-label="Project name"
            maxlength={200}
            submitOn="enter"
            onSubmit={saveName}
            onblur={saveName}
            onkeydown={revertOnEscape}
          />
          <Input
            bind:value={() => descriptionDraft ?? item.description, (next) => (descriptionDraft = next)}
            class="h-auto border-transparent bg-transparent px-1 -mx-1 text-workspace-chrome text-muted-foreground shadow-none hover:border-border focus-visible:border-ring dark:bg-transparent"
            placeholder="Add a description"
            aria-label="Description"
            maxlength={2000}
            submitOn="enter"
            onSubmit={saveDescription}
            onblur={saveDescription}
            onkeydown={revertOnEscape}
          />
        {:else}
          <h1 class="m-0 text-[length:calc(var(--text-workspace-chrome)+8px)] font-semibold tracking-[-0.015em]">{item.name}</h1>
          {#if item.description}<p class="m-0 text-workspace-chrome text-muted-foreground">{item.description}</p>{/if}
        {/if}
        {#if metaLine}<p class="m-0 text-chrome-dense text-muted-foreground">{metaLine}</p>{/if}
        {#if item.isShared && !item.sharedProject}
          <p class="m-0 text-chrome-dense text-muted-foreground">
            {accountStore.isSignedIn
              ? `Solus cannot read this project from your organization now. Its folders on ${projectListStore.hostNameHere} stay.`
              : `Sign in to read this shared project. Its folders on ${projectListStore.hostNameHere} stay.`}
          </p>
        {/if}
        {#if problem}<p class="m-0 text-chrome-dense text-destructive" role="alert">{problem}</p>{/if}
      </header>

      <ProjectFolders {item} />
      <ProjectSharedSetup {item} />
      <div bind:this={sharingSection}>
        <ProjectSharing {item} onShare={() => (isSharing = true)} />
      </div>
    </div>
  </div>
</div>

{#if boardsQuestion === "add"}
  <ProjectQuestionDialog
    title="Load the task boards of this project?"
    text="This project names {item.setup.taskSources.length === 1 ? 'one task board' : `${item.setup.taskSources.length} task boards`}. Solus adds {item.setup.taskSources.length === 1 ? 'it' : 'them'} to your issue sources. You read them with your own account."
    yesLabel="Load the boards"
    noLabel="Not now"
    onAnswer={answerBoards}
  />
{:else if boardsQuestion === "remove"}
  <ProjectQuestionDialog
    title="Remove the task boards of this project too?"
    text="Your issue sources have the boards of this project. Solus can remove them. A board that a different project in your picker names stays."
    yesLabel="Remove the boards"
    noLabel="Keep the boards"
    onAnswer={answerBoards}
  />
{/if}

{#if isAskingDelete}
  <ProjectQuestionDialog
    title="Delete {item.name}?"
    text={item.sharedProject
      ? "Each person who uses this project loses it. The folders on each computer stay."
      : `The project goes away. The folders on ${projectListStore.hostNameHere} stay.`}
    yesLabel="Delete project"
    noLabel="Cancel"
    isDestructive
    onAnswer={(isYes) => void answerDelete(isYes)}
  />
{/if}

{#if isAskingRemove}
  <ProjectQuestionDialog
    title="Remove {item.name} from your picker?"
    text={item.isShared
      ? "Solus forgets which folders on your computers hold this project. The project stays for the people it is shared with, and the folders stay on disk."
      : `The project goes away. The folders on ${projectListStore.hostNameHere} stay.`}
    yesLabel="Remove"
    noLabel="Cancel"
    isDestructive
    onAnswer={(isYes) => { isAskingRemove = false; if (isYes) void removeFromPicker(); }}
  />
{/if}

{#if isSharing}
  <ShareProjectDialog {item} onClose={() => (isSharing = false)} onShared={(projectId) => { isSharing = false; onOpen(projectId); }} />
{/if}
