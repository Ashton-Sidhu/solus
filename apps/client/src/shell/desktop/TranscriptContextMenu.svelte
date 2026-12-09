<script lang="ts">
  import * as ContextMenu from "@solus/workspace-ui/components/ui/context-menu";
  import { getWorkspaceContext } from "@solus/workspace-ui/contexts";
  import { runHost } from "@solus/workspace-ui/contexts/workspace/run-location";
  import { sessionComposerMode } from "@solus/workspace-ui/contexts/sharing/resource-roles";
  import { copyText, toasts } from "@solus/workspace-ui/lib/toasts";
  import { quoteBrowserSelection } from "@solus/client-core/quoted-reply";
  import { effectiveCombo } from "@solus/workspace-ui/lib/keybindings/editing";
  import { formatComboText } from "@solus/workspace-ui/lib/keybindings/match";
  import { contextAtEvent } from "../../lib/transcript-context";

  let { guest = false, readOnly = false }: { guest?: boolean; readOnly?: boolean } = $props();
  const workspace = getWorkspaceContext();
  type Menu = NonNullable<ReturnType<typeof contextAtEvent>>;
  let menu = $state.raw<Menu | null>(null);
  const source = $derived(menu?.tabId ? workspace.sessionFor(menu.tabId) : null);
  const serverId = $derived(runHost(source?.run));
  const writable = $derived(source && !readOnly && !source.readOnlyReason && sessionComposerMode(serverId, source.id) !== "view");
  const citeShortcut = $derived(effectiveCombo("conversation.cite", workspace.settings.keybindings));

  function show(event: MouseEvent | KeyboardEvent) {
    const context = contextAtEvent(event);
    if (!context) return;
    event.preventDefault();
    menu = context;
  }

  async function copy(text: string) {
    if (!(await copyText(text))) toasts.error("Could not copy to clipboard");
  }
</script>

<svelte:window oncontextmenu={show} onkeydown={show} />
{#if menu}
  {#key menu}
    {@const current = menu}
    <ContextMenu.Root onOpenChange={(open) => { if (!open && menu === current) menu = null; }}>
      <ContextMenu.PointTrigger x={current.x} y={current.y} />
      <ContextMenu.Content aria-label="Conversation actions" onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeydown={() => {
          if (current.previouslyFocused instanceof HTMLElement) current.previouslyFocused.focus({ preventScroll: true });
        }}>
        {#if current.quote && current.tabId && writable}
          {@const tabId = current.tabId}
          <ContextMenu.Item onSelect={() => quoteBrowserSelection(current.text, tabId)}>
            Cite
            {#if citeShortcut}<ContextMenu.Shortcut>{formatComboText(citeShortcut)}</ContextMenu.Shortcut>{/if}
          </ContextMenu.Item>
          {#if !guest && source?.agentSessionId}
            <ContextMenu.Item onSelect={() => void workspace.opening.askInNewSession(tabId, current.text).catch(() => toasts.error("Couldn't start a new session"))}>Ask in New Session</ContextMenu.Item>
          {/if}
        {/if}
        {#if current.url}
          {@const url = current.url}
          {#if !guest && serverId}
            {@const hostId = serverId}
            <ContextMenu.Item onSelect={() => void workspace.openUrlInBrowser(url, hostId).catch(() => toasts.error("Couldn't open the link"))}>Open link</ContextMenu.Item>
          {/if}
          <ContextMenu.Item onSelect={() => window.open(url, "_blank", "noopener,noreferrer")}>Open in new browser tab</ContextMenu.Item>
        {/if}
        {#if current.link}
          {@const link = current.link}
          <ContextMenu.Item onSelect={() => void copy(link)}>Copy link</ContextMenu.Item>
        {/if}
        {#if current.text}<ContextMenu.Item onSelect={() => void copy(current.text)}>Copy</ContextMenu.Item>{/if}
        {#if current.transcript}
          {@const transcript = current.transcript}
          <ContextMenu.Item onSelect={() => window.getSelection()?.selectAllChildren(transcript)}>Select all</ContextMenu.Item>
        {/if}
      </ContextMenu.Content>
    </ContextMenu.Root>
  {/key}
{/if}
