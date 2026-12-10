<script lang="ts">
  import { onDestroy } from "svelte";
  import { PROJECT_INSTRUCTIONS_MAX, PROJECT_SETUP_SCRIPT_MAX } from "@solus/contracts/shared-projects";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import { formatComboText } from "../../lib/keybindings/match";
  import EditorField from "../code-editor/EditorField.svelte";
  import type { ProjectSetupSaves } from "./lib/project-setup-saves.svelte";
  import type { SetupTextPart } from "./lib/project-view";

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
  const saveKey = formatComboText({ mod: true, code: "Enter" });
  const isScript = $derived(part === "setupScript");
  const label = $derived(isScript ? "Setup script" : "Instructions");
  const maxLength = $derived(isScript ? PROJECT_SETUP_SCRIPT_MAX : PROJECT_INSTRUCTIONS_MAX);
  let draft = $state<string | null>(null);
  let problem = $state<string | null>(null);

  function edit(next: string) {
    draft = next === item.setup[part] ? null : next;
    problem = null;
  }

  function revert() {
    draft = null;
    problem = null;
  }

  async function save() {
    const sent = draft;
    if (sent === null || sent.length > maxLength) return;
    const refusal = await saves.save(() => (part === "setupScript" ? { setupScript: sent } : { instructions: sent }));
    if (draft !== sent) return;
    problem = refusal;
    if (!refusal) draft = null;
  }

  onDestroy(() => {
    if (!problem) void save();
  });
</script>

<section class="flex min-w-0 flex-col gap-2.5" aria-labelledby={headingId}>
  <h2 id={headingId} class="m-0 text-[length:calc(var(--text-workspace-chrome)+1px)] font-semibold text-foreground">{label}</h2>
  {#key item.canEdit}
    <EditorField
      {label}
      language={isScript ? "shell" : "markdown"}
      value={draft ?? item.setup[part]}
      onChange={item.canEdit ? edit : undefined}
      {readOnlyReason}
      {maxLength}
      status={problem ? { tone: "problem", text: "Not saved" } : null}
      placeholder={isScript ? "bun install" : "Tell each agent how this project works: the build, the tests, the rules."}
      {autofocus}
      onBlur={() => { if (!problem) void save(); }}
      onSubmit={() => void save()}
      onCancel={draft !== null ? revert : item.setup[part].trim() ? undefined : onDismiss}
    />
  {/key}
  {#if problem}
    <p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-destructive" role="alert">{problem} Your text stays in the field. {saveKey} saves it again.</p>
  {:else if isScript}
    <p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-pretty text-muted-foreground">Runs after Set up, and after Solus makes a worktree for a session. If it fails, you get a warning and the session starts.</p>
  {/if}
</section>
