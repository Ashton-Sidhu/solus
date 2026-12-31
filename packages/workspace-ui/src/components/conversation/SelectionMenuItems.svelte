<script lang="ts">
  import { Copy, ExternalLink, Globe, Link, MessageSquarePlus, Quote, TextSelect } from "@lucide/svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { quoteSelection } from "@solus/client-core/quoted-reply";
  import { getWorkspaceContext, hosts } from "../../contexts";
  import { sessionComposerMode } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { effectiveCombo } from "../../lib/keybindings/editing";
  import { formatComboText, IS_WEB } from "../../lib/keybindings/match";
  import { copyText, toasts } from "../../lib/toasts";
  import * as ContextMenu from "../ui/context-menu";
  import type { SelectionContext } from "./lib/selection-context";

  let { context, readOnly = false }: { context: SelectionContext; readOnly?: boolean } = $props();

  const workspace = getWorkspaceContext();
  const { tabId, text, url, link, transcript } = $derived(context);
  const source = $derived(tabId ? workspace.sessionFor(tabId) : null);
  const serverId = $derived(runHost(source?.run));
  const isGuest = $derived(!!serverId && hosts.get(serverId).me.isGuest);
  const isWritable = $derived(source && !readOnly && !source.readOnlyReason && sessionComposerMode(serverId, source.id) !== "view");
  const citeShortcut = $derived(effectiveCombo("conversation.cite", workspace.settings.keybindings));

  async function copySelection() {
    const { selection } = context;
    // The browser's own copy keeps the formatting and runs the page's copy handlers.
    if (selection?.toString() === text && selection.anchorNode?.ownerDocument?.execCommand("copy")) return;
    await copy(text);
  }

  async function copy(value: string) {
    if (!(await copyText(value))) toasts.error("Could not copy to clipboard");
  }

  async function openInDefaultBrowser(target: string) {
    if (!(await localApi.openExternal(target).catch(() => false))) toasts.error("Couldn't open the link");
  }
</script>

{#if context.quote && tabId && isWritable}
  <ContextMenu.Item onSelect={() => quoteSelection(text, tabId)}>
    <Quote /> Cite
    {#if citeShortcut}<ContextMenu.Shortcut>{formatComboText(citeShortcut)}</ContextMenu.Shortcut>{/if}
  </ContextMenu.Item>
  {#if !isGuest && source?.agentSessionId}
    <ContextMenu.Item onSelect={() => void workspace.opening.askInNewSession(tabId, text).catch(() => toasts.error("Couldn't start a new session"))}>
      <MessageSquarePlus /> Ask in New Session
    </ContextMenu.Item>
  {/if}
{/if}
{#if url}
  {#if !isGuest && serverId}
    <ContextMenu.Item onSelect={() => void workspace.openUrlInBrowser(url, serverId).catch(() => toasts.error("Couldn't open the link"))}>
      <Globe /> Open link
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Item onSelect={() => void openInDefaultBrowser(url)}>
    <ExternalLink /> {IS_WEB ? "Open in new browser tab" : "Open in default browser"}
  </ContextMenu.Item>
{/if}
{#if link}
  <ContextMenu.Item onSelect={() => void copy(link)}><Link /> Copy link</ContextMenu.Item>
{/if}
{#if text}
  <ContextMenu.Item onSelect={() => void copySelection()}>
    <Copy /> Copy
    <ContextMenu.Shortcut>{formatComboText({ mod: true, code: "KeyC" })}</ContextMenu.Shortcut>
  </ContextMenu.Item>
{/if}
{#if transcript}
  <ContextMenu.Item onSelect={() => transcript.ownerDocument.getSelection()?.selectAllChildren(transcript)}>
    <TextSelect /> Select all
  </ContextMenu.Item>
{/if}
