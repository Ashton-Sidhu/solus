<script lang="ts">
  import type { PrReferenceToken } from "./reference-tokens";
  import type { AnyExtension, Editor } from "@tiptap/core";
  import { getPullRequestsContext, getWorkspaceContext, getPlanStore } from "../../contexts";
  import type {
    AgentId,
    PlanReference,
    PluginCommandsResult,
    WorkReference,
  } from "@solus/contracts/types";
  import DocumentEditor from "./DocumentEditor.svelte";
  import { referenceExtensions } from "./referenceExtensions";
  import { UnifiedAutocompleteController } from "./autocomplete.svelte";
  import { fleetStore } from "../fleet/fleet.store.svelte";
  import { createTiptapAutocompleteAdapter } from "./tiptap-autocomplete-adapter";
  import UnifiedAutocompleteMenu from "../input/UnifiedAutocompleteMenu.svelte";
  import { createReferenceNavigation } from "./reference-navigation";

  interface Props {
    value: string;
    onValueChange: (md: string) => void;
    onInput?: () => void;
    pluginCommands: PluginCommandsResult;
    provider: AgentId;
    workingDirectory: string | undefined;
    onRefsChange?: (planRefs: PlanReference[], workRefs: WorkReference[]) => void;
    onKeyDown?: (e: KeyboardEvent) => void;
    onPlanRefClick?: (planId: string) => void;
    onWorkRefClick?: (workId: string, title?: string) => void;
    onPrRefClick?: (pr: PrReferenceToken) => void;
    onFileRefClick?: (path: string) => void;
    onFocus?: () => void;
    onBlur?: () => void;
    onEditorReady?: (editor: Editor) => void;
    onModeChange?: (mode: "rich" | "raw") => void;
    extraExtensions?: AnyExtension[];
    placeholder?: string;
    readOnly?: boolean;
    dictation?: boolean;
    maxHeight?: number;
    class?: string;
    style?: string;
    menuPlacement?: "up" | "down";
    useRelativeFilePaths?: boolean;
    dragHandle?: boolean;
  }

  let {
    value,
    onValueChange,
    onInput,
    pluginCommands,
    provider,
    workingDirectory,
    onRefsChange,
    onKeyDown,
    onPlanRefClick,
    onWorkRefClick,
    onPrRefClick,
    onFileRefClick,
    onFocus,
    onBlur,
    onEditorReady,
    onModeChange,
    extraExtensions = [],
    placeholder = "",
    readOnly = false,
    dictation,
    maxHeight,
    class: klass = "",
    style = "",
    menuPlacement = "down",
    useRelativeFilePaths = false,
    dragHandle = true,
  }: Props = $props();

  const session = getWorkspaceContext();
  const pullRequests = getPullRequestsContext();
  const planStore = getPlanStore();
  const referenceNavigation = createReferenceNavigation(session, {
    workingDirectory: () => workingDirectory,
    tabId: () => session.focusedChatTabId ?? session.activeTabId,
  });

  let docEl: ReturnType<typeof DocumentEditor> | null = $state(null);
  const ed = () => docEl?.getEditor() ?? null;
  const autocompleteEditor = createTiptapAutocompleteAdapter(
    ed,
    () => docEl?.focus(),
    () => docEl?.getCursorRect() ?? null,
  );

  const ac = new UnifiedAutocompleteController({
    readOnly: () => readOnly,
    tabId: () => session.activeTabId,
    workingDirectory: () => workingDirectory,
    hosts: () => fleetStore.machines(new Map()),
    useRelativeFilePaths: () => useRelativeFilePaths,
    provider: () => provider,
    includeSolusCommands: () => false,
    pluginCommands: () => pluginCommands,
    onSolusCommand: () => undefined,
    onRefsChange: () => onRefsChange,
    enableSlash: () => false,
    session,
    pullRequests: pullRequests.projects,
    planStore,
    getEditor: () => autocompleteEditor,
  });

  const allExtensions: AnyExtension[] = $derived([
    ...referenceExtensions,
    ...extraExtensions,
  ]);

  const styleAttr = $derived(
    maxHeight ? `max-height:${maxHeight}px;overflow-y:auto;${style}` : style,
  );

  function handleEditorReady(editor: Editor) {
    onEditorReady?.(editor);
    ac.syncRefs();
  }

  function handleInput() {
    onInput?.();
    ac.handleEditorChange(autocompleteEditor.textBeforeCursor());
  }

  function handleKeyDown(e: KeyboardEvent): boolean {
    if (ac.handleKeyDown(e)) return true;
    onKeyDown?.(e);
    return e.defaultPrevented;
  }


  export function focus() {
    docEl?.focus();
  }
  export function getMarkdown(): string {
    return docEl?.getCurrentMarkdown() ?? "";
  }
  export function clearCompletions() {
    ac.clearCompletions();
  }
  export function getMode(): "rich" | "raw" {
    return docEl?.getMode() ?? "rich";
  }
  export function toggleMode() {
    docEl?.toggleMode();
  }
  // oxlint-disable-next-line solus/no-pass-through-wrappers
  export function getEditor(): Editor | null {
    return ed();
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

<DocumentEditor
  bind:this={docEl}
  {value}
  {onValueChange}
  onInput={handleInput}
  onKeyDown={handleKeyDown}
  onEditorReady={handleEditorReady}
  {onModeChange}
  onPlanRefClick={onPlanRefClick ?? referenceNavigation.openPlan}
  onWorkRefClick={onWorkRefClick ?? referenceNavigation.openWork}
  onPrRefClick={onPrRefClick ?? referenceNavigation.openPr}
  onFileRefClick={onFileRefClick ?? referenceNavigation.openFile}
  {onFocus}
  {onBlur}
  extraExtensions={allExtensions}
  {placeholder}
  {readOnly}
  {dictation}
  {dragHandle}
  class={`doc-prompt-editor ${klass}`}
  style={styleAttr}
/>
