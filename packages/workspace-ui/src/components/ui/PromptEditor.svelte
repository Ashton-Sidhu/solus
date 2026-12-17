<script lang="ts">
  import type { PrReferenceToken } from "../editor/reference-tokens";
  import { untrack } from "svelte";
  import type { VoicePartial } from "@solus/contracts/voice-stream";
  import { getPullRequestsContext } from "../../contexts/prs/pull-requests.context.svelte";
  import { getWorkspaceContext } from "../../contexts/workspace/workspace.context.svelte";
  import { getPlanStore } from "../../contexts/plans/plan.store.svelte";
  import type {
    AgentId,
    PlanReference,
    PluginCommandsResult,
    RunConfig,
    SessionReference,
    WorkReference,
  } from "@solus/contracts/types";
  import UnifiedAutocompleteMenu from "../input/UnifiedAutocompleteMenu.svelte";
  import type { ComposerSkills } from "../input/lib/composer-skills.svelte";
  import type { SlashCommand } from "../input/slash-commands";
  import type { McpPromptChoice } from "../input/lib/mcp-prompt-composer.svelte";
  import type { IntegrationResource, IntegrationResourceTemplate } from "@solus/contracts/integration-types";
  import PlainTextEditor from "./plain-text-editor/plain-text-editor.svelte";
  import { UnifiedAutocompleteController } from "../editor/autocomplete.svelte";
  import { fleetStore } from "../fleet/fleet.store.svelte";
  import type { AutocompleteEditor } from "../editor/autocomplete-editor";
  import { resolveAutocompleteScope } from "../editor/autocomplete-scope";
  import { projectMenuItem } from "../editor/unified-autocomplete/rows";
  import { useGitRepositories } from "../project-panel/lib/git-repository-reads.svelte";
  import { createReferenceNavigation } from "../editor/reference-navigation";

  import type { ComposerPaste } from "../input/lib/composer-clipboard";
  import { projectIdOf } from "../../contexts/workspace/run-location";

  interface Props {
    value: string;
    historyKey?: string;
    onValueChange: (md: string) => void;
    pluginCommands: PluginCommandsResult;
    skillPicker?: ComposerSkills;
    onCommandsOpen?: () => void;
    provider: AgentId;
    workingDirectory: string | undefined;
    otherFolders?: readonly string[];
    tabId?: string;
    serverId?: string;
    projectReferenceRun?: RunConfig;
    sessionId?: string;
    onRefsChange?: (
      planRefs: PlanReference[],
      workRefs: WorkReference[],
      sessionRefs: SessionReference[],
    ) => void;
    onEmptyChange?: (empty: boolean) => void;
    includeSolusCommands?: boolean;
    onSolusCommand?: (cmd: SlashCommand) => void;
    onMcpPrompt?: (choice: McpPromptChoice) => void;
    onResource?: (resource: IntegrationResource | IntegrationResourceTemplate) => void;
    onKeyDown?: (e: KeyboardEvent) => void;
    enterInsertsNewline?: boolean;
    onPaste?: (e: ClipboardEvent, paste: ComposerPaste) => void;
    onFocus?: () => void;
    onBlur?: () => void;
    onPlanRefClick?: (planId: string) => void;
    onWorkRefClick?: (workId: string, title?: string) => void;
    onPrRefClick?: (pr: PrReferenceToken) => void;
    onFileRefClick?: (path: string, line?: number) => void;
    onLinkRefClick?: (href: string, title: string) => void;
    placeholder?: string;
    ariaLabel?: string;
    readOnly?: boolean;
    disabled?: boolean;
    voicePartial?: VoicePartial | null;
    mic?: boolean;
    dictation?: boolean;
    maxHeight?: number;
    class?: string;
    menuPlacement?: "up" | "down";
    useRelativeFilePaths?: boolean;
  }

  let {
    value,
    historyKey,
    onValueChange,
    pluginCommands,
    skillPicker,
    provider,
    workingDirectory,
    otherFolders = [],
    tabId,
    serverId,
    projectReferenceRun,
    sessionId,
    onRefsChange,
    onEmptyChange,
    includeSolusCommands = false,
    onSolusCommand,
    onMcpPrompt,
    onCommandsOpen,
    onResource,
    onKeyDown,
    enterInsertsNewline = false,
    onPaste,
    onFocus,
    onBlur,
    onPlanRefClick,
    onWorkRefClick,
    onPrRefClick,
    onFileRefClick,
    onLinkRefClick,
    placeholder = "",
    ariaLabel = "Message input",
    readOnly = false,
    disabled = false,
    voicePartial = null,
    mic = false,
    dictation,
    maxHeight = 140,
    class: klass = "",
    menuPlacement = "up",
    useRelativeFilePaths = false,
  }: Props = $props();

  const session = getWorkspaceContext();
  const pullRequests = getPullRequestsContext();
  const planStore = getPlanStore();
  const autocompleteScope = $derived(
    resolveAutocompleteScope(session, workingDirectory, tabId, serverId),
  );
  const referenceNavigation = createReferenceNavigation(session, {
    workingDirectory: () => workingDirectory,
    tabId: () => tabId,
  });

  let plainTextEditorEl: ReturnType<typeof PlainTextEditor> | null =
    $state(null);
  const autocompleteEditor: AutocompleteEditor = {
    textBeforeCursor: () => plainTextEditorEl?.textBeforeCursor() ?? "",
    cursorRect: () => plainTextEditorEl?.getCursorRect() ?? null,
    focus: () => plainTextEditorEl?.focusAtSelection(),
    replaceTrigger: (pattern, replacement) =>
      plainTextEditorEl?.replaceTrigger(pattern, replacement) ?? false,
    insertReference: (token, pattern) =>
      plainTextEditorEl?.insertReference(token, pattern) ?? false,
    unwrapFileReferenceBeforeCursor: () =>
      plainTextEditorEl?.unwrapFileReferenceBeforeCursor() ?? false,
    extractTrackedReferences: () =>
      plainTextEditorEl?.extractReferences() ?? {
        planRefs: [],
        workRefs: [],
        sessionRefs: [],
      },
    isCaretAtStart: () => plainTextEditorEl?.isCaretAtStart() ?? false,
    isCaretAtLineEnd: () => plainTextEditorEl?.isCaretAtLineEnd() ?? true,
  };

  const ac = new UnifiedAutocompleteController({
    readOnly: () => readOnly,
    tabId: () => autocompleteScope.tabId,
    serverId: () => autocompleteScope.serverId,
    projectItems: () => projectItems,
    sessionId: () => sessionId,
    workingDirectory: () => autocompleteScope.workingDirectory,
    projectId: () => projectIdOf(session.runFor(autocompleteScope.tabId)),
    otherFolders: () => otherFolders,
    hosts: () => fleetStore.machines(new Map()),
    useRelativeFilePaths: () => useRelativeFilePaths,
    provider: () => provider,
    includeSolusCommands: () => includeSolusCommands,
    pluginCommands: () => pluginCommands,
    onSolusCommand: () => onSolusCommand,
    onMcpPrompt: () => onMcpPrompt,
    localSkills: () => skillPicker?.inserting ? undefined : skillPicker?.available,
    onSkill: (skill, pattern, length) => {
      const editor = plainTextEditorEl;
      const insertion = editor?.captureInsertion();
      if (!editor || !insertion) return;
      editor.focusAtSelection();
      void skillPicker?.select?.(skill, {
        length: insertion.length - length,
        isCurrent: () => editor === plainTextEditorEl && insertion.isCurrent(),
        insert(text) {
          if (editor.replaceTrigger(pattern, text)) {
            ac.clearCompletions();
            editor.focusAtSelection();
          }
        },
      });
    },
    onCommandsOpen: () => onCommandsOpen,
    onResource: () => onResource,
    onRefsChange: () => onRefsChange,
    session,
    pullRequests: pullRequests.projects,
    planStore,
    getEditor: () => autocompleteEditor,
  });

  const choosingSkill = $derived(!disabled && !readOnly && ac.trigger?.char === ":");
  $effect(() => {
    if (choosingSkill) return skillPicker?.open();
  });

  const repositories = useGitRepositories({
    get active() { return ac.open && ac.trigger?.char === "@"; },
    get run() { return projectReferenceRun; },
    get session() { return tabId ? session.sessionFor(tabId) : undefined; },
  });
  const projectItems = $derived(repositories.rows.map(projectMenuItem));

  $effect(() => {
    plainTextEditorEl?.setGhostCompletion(ac.open ? ac.ghost : "");
  });

  const decoratedSlashCommands = $derived(ac.commandNames);

  $effect(() => {
    if (plainTextEditorEl) untrack(() => ac.syncRefs());
  });

  function handleEditorInput() {
    if (readOnly) return;
    ac.handleEditorChange(autocompleteEditor.textBeforeCursor(), true, plainTextEditorEl?.isCaretOnFirstLine());
  }

  function handleEditorChange(md: string) {
    if (readOnly) return;
    onValueChange(md);
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (ac.handleKeyDown(e)) return;
    onKeyDown?.(e);
  }


  export function clearCompletions() {
    ac.clearCompletions();
  }
  export function focus(at: "end" | "selection" = "end") {
    if (at === "selection") plainTextEditorEl?.focusAtSelection();
    else plainTextEditorEl?.focus();
  }
  export function setValueAndCursor(
    text: string,
    autoFocus = true,
    ensureTrailingParagraph = false,
  ) {
    plainTextEditorEl?.setValueAndCursor(
      text,
      autoFocus,
      ensureTrailingParagraph,
    );
    ac.handleEditorChange(
      untrack(() => autocompleteEditor.textBeforeCursor() || text),
      false,
      plainTextEditorEl?.isCaretOnFirstLine(),
    );
  }
  export function clearEditor() {
    plainTextEditorEl?.clearEditor();
    ac.clearCompletions();
  }
  export function insertText(text: string) {
    plainTextEditorEl?.insertTextAtSelection(text);
  }
  export function insertTranscript(transcript: string, expectedText?: string) {
    return plainTextEditorEl?.insertTranscript(transcript, expectedText) ?? false;
  }
  export function isCaretAtStart(): boolean {
    return autocompleteEditor.isCaretAtStart();
  }
</script>

{#if ac.open}
  <UnifiedAutocompleteMenu
    rows={ac.rows}
    triggerChar={ac.trigger!.char}
    selectedIndex={ac.selectedIndex}
    anchorRect={ac.cursorAnchorRect}
    onActivate={ac.activate}
    onHover={ac.hoverRow}
    onBack={ac.leaveScope}
    enterVerb={ac.enterVerb}
    tabVerb={ac.tabVerb}
    showTabHint={ac.showTabHint}
    footer={ac.footer}
    sessionPreview={ac.sessionPreview}
    placement={menuPlacement}
    onDismiss={ac.dismiss}
  />
{/if}

<PlainTextEditor
  bind:this={plainTextEditorEl}
  {value}
  {historyKey}
  onValueChange={handleEditorChange}
  onInput={handleEditorInput}
  {onEmptyChange}
  onKeyDown={handleKeyDown}
  {enterInsertsNewline}
  onComposerPaste={onPaste}
  onFocus={() => {
    // Only an open menu sits at the caret. Reading the caret's box on every
    // focus forced a layout each time a session opened; typing a trigger reads
    // it when the menu opens.
    if (ac.open) ac.updateCursorAnchor();
    onFocus?.();
  }}
  {onBlur}
  onPlanRefClick={onPlanRefClick ?? referenceNavigation.openPlan}
  onWorkRefClick={onWorkRefClick ?? referenceNavigation.openWork}
  onPrRefClick={onPrRefClick ?? referenceNavigation.openPr}
  onFileRefClick={onFileRefClick ?? referenceNavigation.openFile}
  onLinkRefClick={onLinkRefClick ?? referenceNavigation.openLink}
  {placeholder}
  {ariaLabel}
  {disabled}
  {voicePartial}
  {mic}
  {dictation}
  {maxHeight}
  referenceChips
  slashCommands={decoratedSlashCommands}
  class={klass}
/>
