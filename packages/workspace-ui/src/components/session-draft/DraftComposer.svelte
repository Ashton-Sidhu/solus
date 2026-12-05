<script lang="ts">
  import type { Snippet } from "svelte";
  import type { PromptDelivery } from "@solus/contracts/types";
  import { getSettingsContext, getWorkspaceContext } from "../../contexts";
  import type { SessionDraft } from "../../contexts/workspace/session-draft.svelte";
  import type { PaneSurfaceProps } from "../ui/lib/pane-surface";
  import InputBar from "../input/InputBar.svelte";
  import InputBarFooter from "../input/InputBarFooter.svelte";
  import InputToolbar from "../input/InputToolbar.svelte";
  import PromptStashButton from "../input/PromptStashButton.svelte";
  import { cn } from "../../lib/utils";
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

<div
  data-slot="composer"
  data-session-drop-area
  class={cn(
    "@container/composer overflow-hidden rounded-3xl bg-(--solus-input-pill-bg) px-3 pb-3 has-[[data-session-drop-target]]:outline-1 has-[[data-session-drop-target]]:outline-dashed has-[[data-session-drop-target]]:outline-primary/50",
    // Over a page the card lifts off it; on a pane it rests with a soft drop
    // in light mode and on its ring alone in dark.
    floating
      ? "shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border),0_8px_32px_color-mix(in_oklch,var(--foreground)_12%,transparent)]"
      : "shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border),0_12px_28px_-18px_rgb(0_0_0/40%)] dark:shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border)]",
  )}
>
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
    {#snippet leadingActions()}
      <InputToolbar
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
          <PromptStashButton
            sourceId={draft.id}
            serverId={runHost(draft.run) ?? session.fallbackServerId ?? LOCAL_SERVER_ID}
            focusComposer={focus}
          />
        {/snippet}
      </InputToolbar>
    {/snippet}
  </InputBar>
</div>

{#if !destinationFixed}
  <InputBarFooter
    {active}
    sourceId={draft.id}
    {paneId}
    {projectPickerAnchor}
    bind:projectPickerOpen
  />
{/if}
