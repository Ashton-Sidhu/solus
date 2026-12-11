<script lang="ts">
  import { PROJECT_INSTRUCTIONS_MAX, PROJECT_SETUP_SCRIPT_MAX } from "@solus/contracts/shared-projects";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import SavedTextField from "../code-editor/SavedTextField.svelte";
  import type { ProjectSetupSaves } from "./lib/project-setup-saves.svelte";
  import { setupDraftKey, type SetupTextPart } from "./lib/project-view";

  interface Props {
    item: ProjectItem;
    saves: ProjectSetupSaves;
    part: SetupTextPart;
    readOnlyReason: string;
    autofocus: boolean;
    onDismiss: () => void;
  }
  let { item, saves, part, readOnlyReason, autofocus, onDismiss }: Props = $props();

  const headingId = $props.id();
  const isScript = $derived(part === "setupScript");
  const label = $derived(isScript ? "Setup script" : "Instructions");
</script>

<section class="flex min-w-0 flex-col gap-2.5" aria-labelledby={headingId}>
  <h2 id={headingId} class="m-0 text-[length:calc(var(--text-workspace-chrome)+1px)] font-semibold text-foreground">{label}</h2>
  {#key item.canEdit}
    <SavedTextField
      draftKey={setupDraftKey(item.id, part)}
      {label}
      language={isScript ? "shell" : "markdown"}
      value={item.setup[part]}
      onSave={(text) => saves.save(() => (part === "setupScript" ? { setupScript: text } : { instructions: text }))}
      readOnlyReason={item.canEdit ? undefined : readOnlyReason}
      maxLength={isScript ? PROJECT_SETUP_SCRIPT_MAX : PROJECT_INSTRUCTIONS_MAX}
      placeholder={isScript ? "bun install" : "Tell each agent how this project works: the build, the tests, the rules."}
      {autofocus}
      onDismiss={item.setup[part].trim() ? undefined : onDismiss}
    />
  {/key}
  {#if isScript}
    <p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-pretty text-muted-foreground">Runs after Set up, and after Solus makes a worktree for a session. If it fails, you get a warning and the session starts.</p>
  {/if}
</section>
