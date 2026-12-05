<script lang="ts">
  import { tokenClassName } from "../editor/tokenStyle";
  import FileIcon from "./file-icon/FileIcon.svelte";
  import { getSurfaceContext, hasSurfaceContext } from "../../contexts/app/surface-context.svelte";
  import { fileDrag } from "../../lib/file-drag";
  import { getMarkdownImageContext } from "../conversation/lib/markdown-image";
  import FileChipMenu from "../conversation/FileChipMenu.svelte";
  import { requestFilePreview } from "../../lib/filePreview";
  import { COMMIT_HASH_RE, codeSpanFileTarget, codeSpanWebUrl, leadingDirs, parentDir } from "./lib/code-span-path";
  import { localApi } from "@solus/client-core/local-api";
  import { boldTextInCodeSpan } from "@solus/document-model/markdown";
  import { hostPathBaseName } from "@solus/contracts/host-path";

  interface Props {
    raw?: string;
    text?: string;
  }
  let { raw = "", text }: Props = $props();

  const host = getMarkdownImageContext();
  const workspace = hasSurfaceContext() ? getSurfaceContext().workspace : null;

  const copyText = $derived(text ?? raw.replace(/^`+|`+$/g, ""));
  const boldText = $derived(boldTextInCodeSpan(copyText));

  const isSha = $derived(COMMIT_HASH_RE.test(copyText));
  const fileTarget = $derived(workspace ? codeSpanFileTarget(copyText) : null);
  const filePath = $derived(fileTarget?.path ?? "");
  const fileLine = $derived(fileTarget?.line);
  const webUrl = $derived(codeSpanWebUrl(copyText));

  function handleWebUrlClick(event: MouseEvent & { currentTarget: HTMLAnchorElement }) {
    if (event.currentTarget.parentElement?.closest("a")) return;
    event.preventDefault();
    if (webUrl) void localApi.openExternal(webUrl);
  }

  function handleFileClick() {
    requestFilePreview({
      path: filePath,
      line: fileLine,
      tabId: workspace!.focusedChatTabId ?? workspace!.activeTabId,
    });
  }

</script>

{#if fileTarget}
  <FileChipMenu path={filePath}>
  {#snippet chip(trigger)}
  <button
    {...trigger}
    type="button"
    class={tokenClassName("file")}
    use:fileDrag={() => {
      const serverId = host?.serverId();
      return serverId ? { serverId, path: filePath, ctx: host?.ctx() } : null;
    }}
    title={copyText}
    onclick={handleFileClick}
  ><span class="solus-token__icon"><FileIcon path={filePath} size={12} /></span><span
      class="solus-token__copy-only">{leadingDirs(filePath)}</span>{#if parentDir(filePath)}<span
      class="solus-token__dir">{parentDir(filePath)}</span>{/if}{hostPathBaseName(filePath)}{fileLine ? `:${fileLine}` : ''}</button>
  {/snippet}
  </FileChipMenu>
{:else if webUrl}
  <a href={webUrl} class="solus-link" onclick={handleWebUrlClick}><code>{copyText}</code></a>
{:else if boldText !== null}
  <strong>{boldText}</strong>
{:else}
  <code class:markdown-sha={isSha}>{copyText}</code>
{/if}
