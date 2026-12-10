<script lang="ts">
  import { Copy as CopyIcon, SquareArrowOutUpRight as OpenIcon, X as RemoveIcon } from "@lucide/svelte";
  import type { EditorId, Place } from "@solus/contracts/types";
  import { getSettingsContext } from "../../contexts";
  import { copyText, toasts } from "../../lib/toasts";
  import { openWorkspaceEditor, workspaceOpenState } from "../../lib/workspace-open";
  import * as DropdownMenu from "../ui/dropdown-menu";

  interface Props {
    place: Place | null;
    path: string | null;
    onRemove: (() => void) | null;
  }
  let { place, path, onRemove }: Props = $props();

  const settings = getSettingsContext();
  const editors = $derived(place ? workspaceOpenState(place.serverId, { readTools: true }).editors : []);
  const editor = $derived(editors.find((each) => each.id === settings.defaultEditor) ?? editors[0]);

  async function openIn(target: Place, editorId: EditorId, editorName: string) {
    const failure = `Could not open ${editorName}`;
    try {
      const isOpen = await openWorkspaceEditor({
        serverId: target.serverId,
        editorId,
        filePaths: [target.path],
        cwd: target.path,
        fallbackTerminalId: settings.fallbackTerminal,
      });
      if (!isOpen) toasts.error(failure);
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : failure);
    }
  }

  async function copyPath(text: string) {
    if (await copyText(text)) toasts.success("Path copied");
  }
</script>

{#if place && editor}
  <DropdownMenu.Item onSelect={() => void openIn(place, editor.id, editor.name)}>
    <OpenIcon size={16} aria-hidden="true" />
    Open in {editor.name}
  </DropdownMenu.Item>
{/if}
{#if path}
  <DropdownMenu.Item onSelect={() => void copyPath(path)}>
    <CopyIcon size={16} aria-hidden="true" />
    Copy path
  </DropdownMenu.Item>
{/if}
{#if onRemove}
  {#if path}<DropdownMenu.Separator />{/if}
  <DropdownMenu.Item onSelect={onRemove}>
    <RemoveIcon size={16} aria-hidden="true" />
    Remove from project
  </DropdownMenu.Item>
{/if}
