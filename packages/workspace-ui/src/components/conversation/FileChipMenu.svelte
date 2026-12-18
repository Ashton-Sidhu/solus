<script lang="ts">
  import type { ComponentProps, Snippet } from "svelte";
  import { Copy, Download, FileDiff } from "@lucide/svelte";
  import * as ContextMenu from "../ui/context-menu";
  import FileOpenMenuItems from "../files/FileOpenMenuItems.svelte";
  import { fileOpenEditors, fileOpenPath, fileOpenRoute, openFileAction, type FileOpenAction } from "../files/lib/file-open-actions";
  import { canSaveCheckoutFile, saveCheckoutFile } from "../files/lib/save-checkout-file";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { copyText, toasts } from "../../lib/toasts";
  import { getMarkdownImageContext } from "./lib/markdown-image";
  import { fileChipMenuEntries } from "./lib/file-chip-menu";
  import { hasNativeContextMenu, offerNativeContextMenuItems } from "./lib/native-context-menu";
  import { isAbsoluteHostPath } from "@solus/contracts/host-path";

  type TriggerProps = Parameters<NonNullable<ComponentProps<typeof ContextMenu.Trigger>["child"]>>[0]["props"];

  let { path, chip }: { path: string; chip: Snippet<[TriggerProps]> } = $props();

  const host = getMarkdownImageContext();

  const openDiff = $derived(host?.diffFor?.(path));
  const isFolder = $derived(/[\\/]$/.test(path));
  const serverId = $derived(host?.serverId());
  const cwd = $derived(host?.cwd());
  const hasFileBase = $derived(isAbsoluteHostPath(path) || path.startsWith("~") || (!!cwd && cwd !== "~"));
  const canSaveFile = $derived(!!serverId && hasFileBase && !isFolder && canSaveCheckoutFile(serverId));
  const openRoute = $derived(serverId && host?.api() && host.ctx() ? fileOpenRoute(serverId) : null);
  const openPath = $derived(openRoute ? fileOpenPath(openRoute, cwd ?? "", path, isFolder) : null);

  function saveFile() {
    const api = host?.api();
    const ctx = host?.ctx();
    if (serverId && ctx && api) void saveCheckoutFile({ serverId, api, ctx, cwd, path });
  }

  function openFile(action: FileOpenAction) {
    const api = host?.api();
    const ctx = host?.ctx();
    if (serverId && ctx && api) void openFileAction(action, { serverId, api, ctx, cwd: cwd ?? "", path, isFolder });
  }

  function offerNativeItems(event: MouseEvent) {
    if (event.defaultPrevented) return;
    const route = openRoute && openPath ? openRoute : null;
    offerNativeContextMenuItems(fileChipMenuEntries({
      route,
      editors: route && openPath ? fileOpenEditors(route, openPath) : [],
      isFolder,
      canSave: canSaveFile,
      openDiff,
      open: openFile,
      save: saveFile,
      copyPath: () => void copyFilePath(),
    }));
  }

  async function copyFilePath() {
    const write = copyText(openPath ?? path);
    requestInputFocus();
    if (await write) toasts.success("Path copied");
    else toasts.error("Could not copy path");
  }
</script>

{#if hasNativeContextMenu()}{@render chip({ oncontextmenu: offerNativeItems })}{:else}<ContextMenu.Root><ContextMenu.Trigger>{#snippet child({ props })}{@render chip(props)}{/snippet}</ContextMenu.Trigger><ContextMenu.Content class="min-w-48">
    {#if openDiff}
      <ContextMenu.Item onSelect={openDiff}><FileDiff /> Open diff</ContextMenu.Item>
    {/if}
    {#if openRoute && openPath}
      <FileOpenMenuItems route={openRoute} path={openPath} {isFolder} onSelect={openFile} />
    {/if}
    {#if canSaveFile}
      <ContextMenu.Item onSelect={saveFile}><Download /> Save file</ContextMenu.Item>
    {/if}
    <ContextMenu.Item onSelect={copyFilePath}><Copy /> Copy path</ContextMenu.Item>
  </ContextMenu.Content></ContextMenu.Root>{/if}
