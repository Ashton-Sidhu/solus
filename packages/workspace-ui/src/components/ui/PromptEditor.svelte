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
  import type { SlashCommand } from "../input/slash-commands";
  import type { McpPromptChoice } from "../input/lib/mcp-prompt-composer.svelte";
  import type { IntegrationResource, IntegrationResourceTemplate } from "@solus/contracts/integration-types";
  import PlainTextEditor from "./plain-text-editor/plain-text-editor.svelte";
  import { UnifiedAutocompleteController } from "../editor/autocomplete.svelte";
  import { fleetStore } from "../fleet/fleet.store.svelte";
  import type { AutocompleteEditor } from "../editor/autocomplete-editor";
  import { otherProjects, projectReferenceScope, resolveAutocompleteScope } from "../editor/autocomplete-scope";
  import { projectMenuItem } from "../editor/unified-autocomplete/rows";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import { createReferenceNavigation } from "../editor/reference-navigation";

  import type { ComposerPaste } from "../input/lib/composer-clipboard";
  import { codebaseOf } from "../../contexts/workspace/run-location";

  interface Props {
    value: string;
    onValueChange: (md: string) => void;
    /** Plugin/skill/builtin command set used to populate the slash menu. */
    pluginCommands: PluginCommandsResult;
    /** Called each time the slash menu opens, so the owner of `pluginCommands` can read an old list again. */
    onCommandsOpen?: () => void;
    /** Provider whose built-in commands appear in the slash menu. */
    provider: AgentId;
    /** Directory used for @-file search, plan preload, and work loading. */
    workingDirectory: string | undefined;
    /** Folders that `@` and `#` also search, on the same host as `workingDirectory`. */
    otherFolders?: readonly string[];
    /** Session tab whose checkout and host own autocomplete requests. */
    tabId?: string;
    /** Host selected for a run that may not have a tab yet. */
    serverId?: string;
    /** The chat composer’s run for project lookup, which can differ from the file search host. */
    projectReferenceRun?: RunConfig;
    /** Session whose changed files appear under "Open in this session". */
    sessionId?: string;
    /** Notified whenever the editor's plan/work/session references change. */
    onRefsChange?: (
      planRefs: PlanReference[],
      workRefs: WorkReference[],
      sessionRefs: SessionReference[],
    ) => void;
    /** Synchronous emptiness signal — lets callers gate
     *  UI like a send button without waiting on the debounced markdown emit. */
    onEmptyChange?: (empty: boolean) => void;
    /** Include Solus built-in commands (/clear …) in the slash menu. The input
     *  bar wants them; the automation editor does not. */
    includeSolusCommands?: boolean;
    /** Invoked when a Solus built-in command is accepted — the caller decides
     *  whether to execute it or insert text. Only fires when
     *  `includeSolusCommands` is true. */
    onSolusCommand?: (cmd: SlashCommand) => void;
    /** Lists the host's MCP prompts in the slash menu and receives the chosen
     *  row. Only a composer that sends sets it (mcp-first-class.md §10). */
    onMcpPrompt?: (choice: McpPromptChoice) => void;
    /** Attaches an MCP resource picked under `@`, or opens a template's argument form; without it `@` lists files only. */
    onResource?: (resource: IntegrationResource | IntegrationResourceTemplate) => void;
    /** Forwarded keydown — only fires when no autocomplete menu consumed it. */
    onKeyDown?: (e: KeyboardEvent) => void;
    /** When true, plain Enter inserts a newline instead of being swallowed for a
     *  send action. Used by editors with no "send" (e.g. the automation prompt). */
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
    /** What a screen reader calls the field. */
    ariaLabel?: string;
    /** Blocks ref insertion / command execution (read-only session). */
    readOnly?: boolean;
    /** Disables the underlying editor (read-only, connecting, transcribing…). */
    disabled?: boolean;
    /** Live dictation, drawn at the caret until the transcript lands there. */
    voicePartial?: VoicePartial | null;
    /** Show push-to-talk for prose editors outside the main input bar. */
    mic?: boolean;
    /** Enable the voice shortcut even when the idle mic is hidden. */
    dictation?: boolean;
    maxHeight?: number;
    class?: string;
    /** Whether autocomplete menus grow upward (above the cursor) or downward.
     *  Composers anchored near the top of the screen (e.g. the task modal) want
     *  "down" so menus don't clip off the top edge. */
    menuPlacement?: "up" | "down";
    /** Insert @-file references as project-relative paths (FileMatch.display)
     *  instead of absolute paths. Used where the prompt is persisted and read
     *  back inside the project (e.g. a task description). */
    useRelativeFilePaths?: boolean;
  }

  let {
    value,
    onValueChange,
    pluginCommands,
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
  const projectItems = $derived.by(() => {
    if (!projectReferenceRun) return [];
    const { serverId, excludedPaths } = projectReferenceScope(projectReferenceRun);
    return otherProjects(projectsStore.projectsFor(serverId), excludedPaths).map(projectMenuItem);
  });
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

  // The reference-autocomplete state machine is editor-neutral; this component
  // hosts its menu and connects it to the lightweight CodeMirror composer.
  const ac = new UnifiedAutocompleteController({
    readOnly: () => readOnly,
    tabId: () => autocompleteScope.tabId,
    serverId: () => autocompleteScope.serverId,
    projectItems: () => projectItems,
    sessionId: () => sessionId,
    workingDirectory: () => autocompleteScope.workingDirectory,
    codebaseId: () => codebaseOf(session.runFor(autocompleteScope.tabId)),
    otherFolders: () => otherFolders,
    // The chip says whether a host answers, not what runs on it, so the menu needs no session counts.
    hosts: () => fleetStore.machines(new Map()),
    useRelativeFilePaths: () => useRelativeFilePaths,
    provider: () => provider,
    includeSolusCommands: () => includeSolusCommands,
    pluginCommands: () => pluginCommands,
    onSolusCommand: () => onSolusCommand,
    onMcpPrompt: () => onMcpPrompt,
    onCommandsOpen: () => onCommandsOpen,
    onResource: () => onResource,
    onRefsChange: () => onRefsChange,
    session,
    pullRequests: pullRequests.projects,
    planStore,
    getEditor: () => autocompleteEditor,
  });

  // The completion is drawn by the editor, not the menu, so it sits exactly
  // where the next typed character would go.
  $effect(() => {
    plainTextEditorEl?.setGhostCompletion(ac.open ? ac.ghost : "");
  });

  const decoratedSlashCommands = $derived(ac.commandNames);

  // Emit refs parsed from the starting value once the editor mounts. setContent
  // fires no update event, so without this a caller editing an automation never
  // learns about the plan/work tokens already in the saved prompt.
  $effect(() => {
    if (plainTextEditorEl) untrack(() => ac.syncRefs());
  });

  // Synchronous per-keystroke channel: autocomplete triggers must track the
  // caret immediately. CodeMirror emits plain markdown synchronously, so there
  // is no serialization debounce in the typing path.
  function handleEditorInput() {
    if (readOnly) return;
    ac.handleEditorChange(autocompleteEditor.textBeforeCursor(), true);
  }

  function handleEditorChange(md: string) {
    if (readOnly) return;
    onValueChange(md);
  }

  function handleKeyDown(e: KeyboardEvent) {
    // A menu consumed the key; otherwise hand back to the caller (history nav,
    // send, …).
    if (ac.handleKeyDown(e)) return;
    onKeyDown?.(e);
  }

  // ─── Exposed editor methods ───

  export function clearCompletions() {
    ac.clearCompletions();
  }
  export function focus() {
    plainTextEditorEl?.focus();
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
    // Re-evaluate the trigger so prompt-history navigation keeps the menu in
    // sync (setContent fires no editor update).
    ac.handleEditorChange(
      untrack(() => autocompleteEditor.textBeforeCursor() || text),
    );
  }
  export function clearEditor() {
    plainTextEditorEl?.clearEditor();
    ac.clearCompletions();
  }
  export function insertTranscript(transcript: string) {
    plainTextEditorEl?.insertTranscript(transcript);
  }
  export function isCaretAtStart(): boolean {
    return autocompleteEditor.isCaretAtStart();
  }
  export function insertSessionReferences(
    sessions: readonly SessionReference[],
  ): boolean {
    return plainTextEditorEl?.insertSessionReferences(sessions) ?? false;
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
