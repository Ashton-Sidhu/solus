<script lang="ts">
  import { onDestroy } from "svelte";
  import { getWorkspaceContext } from "../../contexts";
  import type { SessionDraft } from "../../contexts/workspace/session-draft.svelte";
  import type { CreateTabOptions } from "../../contexts/workspace/workspace.context.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import type { PaneSurfaceProps } from "../ui/lib/pane-surface";
  import FloatingComposer from "../ui/floating-composer/FloatingComposer.svelte";
  import DraftComposer from "../session-draft/DraftComposer.svelte";

  interface Props extends Pick<PaneSurfaceProps, "onAttachFile" | "onScreenshot"> {
    paneId: string;
    aim: CreateTabOptions;
    cwd?: string;
    sendFirstPrompt?: (tabId: string, text: string) => void;
    destinationFixed?: boolean;
    label?: string;
    class?: string;
    glyph?: boolean;
    panelClass?: string;
    expanded?: boolean;
    onOpen?: () => void;
  }
  let {
    paneId,
    aim,
    cwd,
    sendFirstPrompt,
    destinationFixed = false,
    label = "Work with this page",
    class: glyphClass,
    glyph = true,
    panelClass,
    expanded = $bindable(false),
    onAttachFile,
    onScreenshot,
    onOpen,
  }: Props = $props();

  const session = getWorkspaceContext();

  let draft = $state.raw<SessionDraft | null>(null);
  let shown = $state.raw<SessionDraft | null>(null);
  let composerInput = $state<ReturnType<typeof DraftComposer> | null>(null);
  const hasUnsent = $derived(!!draft && !draft.isEmpty);

  let floating = $state<ReturnType<typeof FloatingComposer> | null>(null);

  function expand() {
    onOpen?.();
    draft ??= session.drafts.openDockedDraft({ ...aim, via: "click" }, cwd);
    shown = draft;
  }

  export function foldComposer() {
    if (expanded) void floating?.fold(false);
  }

  export function open() {
    floating?.open();
  }

  export function hasUnsentDraft(): boolean {
    return hasUnsent;
  }

  function fold() {
    expanded = false;
    if (draft?.isEmpty) {
      session.drafts.undockDraft(draft.id);
      draft = null;
    }
  }

  onDestroy(() => {
    if (draft) session.drafts.undockDraft(draft.id);
  });

  function start(current: SessionDraft, text: string): string | null {
    const besidePage = session.hasCompanionPanes;
    const tabId = session.drafts.startSessionDraft(current.id, { via: "click", activate: !besidePage });
    if (!tabId) return null;
    draft = null;
    const started = session.sessionFor(tabId);
    if (besidePage) {
      if (started) session.openChatSurface(started.id);
      requestInputFocus({ tabId });
    } else {
      session.router.closePane(paneId);
    }
    if (sendFirstPrompt) {
      sendFirstPrompt(tabId, text);
      return tabId;
    }
    return session.dispatch.sendMessage(text, undefined, tabId) ? tabId : null;
  }

  function dispatch(text: string): boolean {
    const current = draft;
    return !!current && start(current, text) !== null;
  }
</script>

<FloatingComposer
  bind:this={floating}
  bind:expanded
  {label}
  {hasUnsent}
  {glyph}
  {panelClass}
  class={glyphClass}
  onExpand={expand}
  onFold={fold}
  onOpened={() => composerInput?.focus()}
>
  {#if shown}
    <DraftComposer
      bind:this={composerInput}
      draft={shown}
      {paneId}
      active
      isPrimary={false}
      floating
      {destinationFixed}
      maxHeight={200}
      idlePlaceholder={`${label}…`}
      onDispatch={dispatch}
      onSent={() => (expanded = false)}
      {onAttachFile}
      {onScreenshot}
    />
  {/if}
</FloatingComposer>
