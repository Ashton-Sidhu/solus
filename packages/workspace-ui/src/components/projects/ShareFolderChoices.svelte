<script lang="ts">
  import type { ProjectFolder } from "@solus/client-core/project-folders";
  import { projectMark } from "@solus/contracts/project-badge";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import { FOLDER_CHOICES, folderChoiceOf, type FolderChoice } from "../../contexts/projects/folder-choices";
  import * as Select from "../ui/select";
  import ProjectTile from "../ui/ProjectTile.svelte";
  import { tileFolderOf } from "./lib/tile-folder";
  import { folderChoiceLabel, folderChoiceNote, folderHostName } from "./lib/project-view";

  interface Props {
    ready: ProjectFolder[];
    toChoose: ProjectFolder[];
    choices: ReadonlyMap<string, FolderChoice>;
    disabled?: boolean;
    onChange: (folderKey: string, choice: FolderChoice) => void;
  }
  let { ready, toChoose, choices, disabled = false, onChange }: Props = $props();

  const hostNameOf = (hostId: string) => projectsStore.hostNameOf(hostId);
</script>

{#snippet tile(folder: ProjectFolder)}
  <ProjectTile
    mark={projectMark({ name: folder.name, badge: folder.repositoryKey ? undefined : { color: "gray" } })}
    folders={[tileFolderOf(folder, (hostId) => projectsStore.hostOf(hostId))]}
  />
{/snippet}

<div class="flex flex-col gap-3">
  {#if ready.length > 0}
    <section class="flex flex-col gap-1" aria-label="Folders that teammates can clone">
      <h3 class="m-0 text-chrome-dense font-medium text-muted-foreground">Teammates can clone</h3>
      {#each ready as folder (folder.key)}
        <div class="flex min-h-9 min-w-0 items-center gap-2.5">
          <span class="inline-flex size-4 shrink-0">{@render tile(folder)}</span>
          <span class="min-w-0 shrink-0 truncate text-workspace-chrome text-foreground">{folder.name}</span>
          <span class="min-w-0 flex-1 truncate text-chrome-dense text-muted-foreground">{folder.repositoryKey}</span>
        </div>
      {/each}
    </section>
  {/if}
  {#if toChoose.length > 0}
    <section class="flex flex-col gap-1" aria-label="Folders with no remote">
      <h3 class="m-0 text-chrome-dense font-medium text-muted-foreground">No remote — choose where each folder goes</h3>
      {#each toChoose as folder (folder.key)}
        {@const choice = choices.get(folder.key) ?? "keep-in-solus"}
        {@const hostName = folderHostName(folder, hostNameOf)}
        <div class="flex min-w-0 flex-col gap-0.5 py-1">
          <div class="flex min-h-9 min-w-0 items-center gap-2.5">
            <span class="inline-flex size-4 shrink-0">{@render tile(folder)}</span>
            <span class="min-w-0 flex-1 truncate text-workspace-chrome text-foreground">{folder.name}</span>
            <Select.Root type="single" value={choice} {disabled} onValueChange={(next) => { const picked = folderChoiceOf(next); if (picked) onChange(folder.key, picked); }}>
              <Select.Trigger size="sm" aria-label="Where {folder.name} goes" class="h-8 w-auto max-w-56 shrink-0 rounded-lg text-chrome-dense">
                <span class="truncate">{folderChoiceLabel(choice, hostName)}</span>
              </Select.Trigger>
              <Select.Content align="end" class="min-w-48">
                {#each FOLDER_CHOICES as option (option)}
                  <Select.Item value={option} label={folderChoiceLabel(option, hostName)} />
                {/each}
              </Select.Content>
            </Select.Root>
          </div>
          <p class="m-0 pl-6.5 text-chrome-dense text-muted-foreground">{folderChoiceNote(choice, hostName)}</p>
        </div>
      {/each}
    </section>
  {/if}
</div>
