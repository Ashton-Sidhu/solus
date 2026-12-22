<script lang="ts">
  import type { Snippet } from "svelte";
  import type { PromptDelivery } from "@solus/contracts/types";
  import { getSettingsContext, getWorkspaceContext } from "../../contexts";
  import type { SessionDraft } from "../../contexts/workspace/session-draft.svelte";
  import type { PaneSurfaceProps } from "../ui/lib/pane-surface";
  import ComposerCard from "../input/ComposerCard.svelte";
  import InputBar from "../input/InputBar.svelte";
  import InputBarFooter from "../input/InputBarFooter.svelte";
  import InputToolbar from "../input/InputToolbar.svelte";
  import PromptStashButton from "../input/PromptStashButton.svelte";
  import { draftModelSelection } from "./lib/draft-selection";
  import { useDraftPreflight } from "./lib/draft-preflight.svelte";
  import { checkoutPlace, runHost, isChatRun, runDirectoryName } from "../../contexts/workspace/run-location";
  import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";

  interface Props extends Pick<PaneSurfaceProps, "onAttachFile" | "onScreenshot"> {
    draft: SessionDraft;
    paneId: string;
    active: boolean;
    isPrimary: boolean;
    spacious?: boolean;
    floating?: boolean;
    destinationFixed?: boolean;
    maxHeight?: number;
    idlePlaceholder?: string;
    onDispatch: (text: string, delivery: PromptDelivery) => boolean;
    onDispatchInBackground?: (text: string) => boolean;
    onSent?: () => void;
    actions?: Snippet;
    projectPickerOpen?: boolean;
    projectPickerAnchor?: HTMLElement | null;
  }
  let {
    draft,
    paneId,
    active,
    isPrimary,
    spacious = false,
    floating = false,
    destinationFixed = false,
    maxHeight,
    idlePlaceholder,
    onDispatch,
    onDispatchInBackground,
    onSent,
    actions,
    projectPickerOpen = $bindable(false),
    projectPickerAnchor = null,
    onAttachFile,
    onScreenshot,
  }: Props = $props();

  const session = getWorkspaceContext();
  const theme = getSettingsContext();
  let composerInput = $state<ReturnType<typeof InputBar> | null>(null);

  const preflight = useDraftPreflight(() => draft);
  const modelSelection = draftModelSelection(
    () => draft,
    () => session.defaultRunConfig.provider ?? theme.activeAgent,
  );

  export function focus() {
    composerInput?.focus();
  }

  async function attachFile() {
    if (onAttachFile) {
      await onAttachFile(draft.id);
      return;
    }
    const current = draft;
    const files = await session
      .apiForRun(current.run)
      .attachFiles(session.ctxForDirectory(runDirectoryName(current.run)));
    for (const file of files ?? []) current.prompt.attachments.push(file);
  }
</script>

<ComposerCard {floating}>
  <InputBar
    bind:this={composerInput}
    {active}
    {spacious}
    {maxHeight}
    sessionId={null}
    {isPrimary}
    {paneId}
    run={draft.run}
    onRun={(next) => draft.applyRun(next)}
    draftId={draft.id}
    pluginCommands={preflight.pluginCommands}
    boundWorkId={draft.boundWorkId}
    onUnbindWork={() => (draft.boundWorkId = null)}
    collapseWhenIdle={false}
    {idlePlaceholder}
    bind:prompt={() => draft.prompt, (next) => (draft.prompt = next)}
    {onDispatch}
    {onDispatchInBackground}
    {onSent}
  >
    {#snippet leadingActions(onTakePhoto, onAttachSecret)}
      <InputToolbar
        {onTakePhoto}
        {onAttachSecret}
        {paneId}
        {active}
        {spacious}
        showDestination={false}
        {isPrimary}
        draftId={draft.id}
        run={draft.run}
        onRun={(next) => draft.applyRun(next)}
        selection={modelSelection}
        onAttachFile={attachFile}
        {onScreenshot}
        chatSourceId={!destinationFixed && isChatRun(draft.run) ? draft.id : null}
      >
        {#snippet trailingActions()}
          {@render actions?.()}
          <PromptStashButton
            sourceId={draft.id}
            serverId={runHost(draft.run) ?? session.fallbackServerId ?? LOCAL_SERVER_ID}
            focusComposer={focus}
          />
        {/snippet}
      </InputToolbar>
    {/snippet}
  </InputBar>
</ComposerCard>

{#if !destinationFixed}
  <InputBarFooter
    {active}
    sourceId={draft.id}
    {paneId}
    {projectPickerAnchor}
    bind:projectPickerOpen
  />
{/if}
