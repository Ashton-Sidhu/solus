<script module lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import { installChipSelection } from "../../lib/chip-selection";

  const failedFaviconUrls = new SvelteSet<string>();
  installChipSelection();
</script>

<script lang="ts">
  import Icon from "@iconify/svelte";
  import { webLinkIcon } from "@solus/client-core/web-link-icon";
  import FileChipMenu from "./FileChipMenu.svelte";
  import { fileDrag } from "../../lib/file-drag";
  import { localApi } from "@solus/client-core/local-api";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { Globe as GlobeIcon, MessageCircleMore as ChatCircleDotsIcon, FileText as FileTextIcon, Server as ServerIcon, Workflow as WorkflowIcon } from "@lucide/svelte";
  import { GitPullRequestIcon, IssueOpenedIcon } from "../ui/octicons";
  import { getClientShellContext, getSurfaceContext } from "../../contexts";
  import { filePreviewMediaKind, parseFileHref, requestFilePreview, type FilePreviewRequest } from "../../lib/filePreview";
  import { routeForHref } from "../../lib/agent-links";
  import { hoverIntent } from "../../lib/hover-intent";
  import FileIcon from "../ui/file-icon/FileIcon.svelte";
  import { tokenClassName } from "../editor/tokenStyle";
  import { codeFileLinkLabel } from "./lib/assistant-markdown";
  import { fileLinkCopyParts, linkReference } from "./lib/markdown-text";
  import { fileReferenceText } from "../editor/reference-tokens";
  import { fileLinkTooltip } from "./lib/file-link-path";
  import { assetUrlCache } from "../artifact/lib/asset-url";
  import { getMarkdownImageContext, markdownAssetId, previewChatFile } from "./lib/markdown-image";
  import { parseSessionHref } from "@solus/contracts/session-link";
  import { parseHostHref } from "@solus/contracts/host-link";
  import { projectFolderMarkdown, projectFolderPath } from "@solus/contracts/project-folder-reference";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import { connectionsNav } from "../connections/connections-nav.svelte";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import { isCloudHost } from "../servers/lib/managed-host";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { sessionMetaLabel } from "../workspace/lib/session-labels.svelte";
  import { agentConversationMeta } from "./agent-conversation/agent-conversation-meta.store.svelte";
  import { resolveSessionLinkMeta } from "./lib/session-link";
  import { getSessionLinkContext } from "./lib/session-link-context";
  import type { Snippet } from "svelte";
  import { checkoutPlace } from "../../contexts/workspace/run-location";

  interface Props {
    href?: string;
    title?: string;
    text?: string;
    children?: Snippet;
  }
  let { href = "", title = undefined, text = undefined, children }: Props = $props();

  type Status = "pending" | "accepted" | "rejected";

  const VARIANT_FOR = {
    pending: "plan-pending",
    accepted: "plan-accepted",
    rejected: "plan-rejected",
  } satisfies Record<Status, "plan-pending" | "plan-accepted" | "plan-rejected">;

  const session = getSurfaceContext().workspace;
  const shell = getClientShellContext();
  const sessionLinkContext = getSessionLinkContext();
  const assetContext = getMarkdownImageContext();

  const isPlanRef = $derived(href.startsWith("plan://"));
  const isWorkRef = $derived(href.startsWith("work://"));
  const isPrRef = $derived(href.startsWith("pr://"));
  const isTaskRef = $derived(href.startsWith("task://"));
  const isAutomationRef = $derived(href.startsWith("automation://"));
  const sessionParams = $derived(parseSessionHref(href));
  const sessionHostId = $derived(sessionParams?.serverId ?? sessionLinkContext?.serverId());
  const unlabeledSessionId = $derived(sessionParams && parseSessionHref(text ?? "") ? sessionParams.sessionId : null);
  const listedSessionTitle = $derived(unlabeledSessionId ? sessionListStore.listed(unlabeledSessionId)?.title : null);
  const sessionLabel = $derived(
    unlabeledSessionId
      ? listedSessionTitle || sessionMetaLabel(agentConversationMeta.metaFor(unlabeledSessionId) ?? null) || `Session ${unlabeledSessionId.slice(0, 8)}`
      : null,
  );
  const reference = $derived(linkReference(sessionLabel ?? text ?? "", href));

  $effect(() => {
    if (!unlabeledSessionId || listedSessionTitle || !sessionHostId) return;
    if (serversStore.readinessFor(sessionHostId).readiness !== "ready") return;
    return agentConversationMeta.retain(unlabeledSessionId, serverConnections.apiFor(sessionHostId), sessionHostId);
  });
  const hostRef = $derived(parseHostHref(href, text ?? ""));
  const knownHost = $derived(
    hostRef ? (serversStore.servers.find((server) => server.id === serverConnections.resolveId(hostRef.serverId)) ?? null) : null,
  );
  const hostSystem = $derived(knownHost?.os ?? hostRef?.system);
  const isCloudHostRef = $derived(isCloudHost(knownHost?.uplink));
  const hostFacts = $derived(
    hostRef ? [knownHost ? null : "Not one of your hosts", hostRef.route, hostRef.address, hostRef.state].filter(Boolean).join(" · ") : undefined,
  );
  const projectFolder = $derived(projectFolderPath(href));
  const fileRef = $derived<FilePreviewRequest | null>(
    projectFolder ? { path: projectFolder } : parseFileHref(href),
  );
  const assetId = $derived(markdownAssetId(href));
  let assetHref = $state("");

  $effect(() => {
    const currentAssetId = assetId;
    const serverId = assetContext?.serverId();
    const api = assetContext?.api();
    if (!currentAssetId || !serverId || !api || filePreviewMediaKind(href)) {
      assetHref = "";
      return;
    }
    let cancelled = false;
    void assetUrlCache.resolve({
      serverId,
      assetId: currentAssetId,
      name: text,
      origin: serverConnections.httpOriginFor(serverId),
      api,
      ctx: assetContext?.ctx(),
    }).then((url) => {
      if (!cancelled) assetHref = url;
    }).catch(() => {
      if (!cancelled) assetHref = "";
    });
    return () => {
      cancelled = true;
    };
  });
  const codeFileLabel = $derived(codeFileLinkLabel(text, fileRef?.line));
  const fileCopyParts = $derived(
    fileRef
      ? fileLinkCopyParts(fileRef.path, fileRef.line, `${codeFileLabel ?? text ?? ""}${fileRef.line ? `:${fileRef.line}` : ""}`)
      : null,
  );
  const fileReference = $derived(
    projectFolder
      ? projectFolderMarkdown(projectFolder)
      : fileRef ? fileReferenceText(fileRef.line ? `${fileRef.path}:${fileRef.line}` : fileRef.path) : undefined,
  );
  const fileLinkWorkingDirectory = $derived(
    assetContext?.cwd() ?? checkoutPlace(session?.sessionFor(session.focusedChatTabId ?? session.activeTabId)?.run)?.path,
  );
  const linkRoute = $derived(
    routeForHref(href, { title, serverId: sessionLinkContext?.serverId() }),
  );
  const prSourceUrl = $derived(
    linkRoute?.name === "prReview" && /^https:\/\//i.test(href) ? href : undefined,
  );
  const warmPrLink = $derived(
    session && linkRoute?.name === "prReview"
      ? hoverIntent(() => session.warmRoute(linkRoute, { sourceUrl: prSourceUrl }))
      : undefined,
  );
  const planStatus = $derived.by<Status>(() => {
    try {
      const status = new URL(href).searchParams.get("status");
      return status === "accepted" || status === "rejected" ? status : "pending";
    } catch {
      return "pending";
    }
  });

  const webIcon = $derived(webLinkIcon(href));
  const faviconUrl = $derived(webIcon?.kind === "favicon" ? webIcon.url : null);

  function openHost() {
    if (!session || !knownHost) return;
    connectionsNav.open(knownHost.id);
    session.showSettings("api-access", "click");
  }

  function openMedia(mediaKind: "image" | "video") {
    if (!session) return;
    requestFilePreview({
      path: fileRef?.path ?? href,
      mediaKind,
      tabId: assetContext?.tabId?.() ?? session.focusedChatTabId ?? session.activeTabId,
      source: { serverId: assetContext?.serverId(), cwd: assetContext?.cwd(), ctx: assetContext?.ctx() },
    });
  }

  function openSessionLink() {
    if (!sessionParams || !session) return;
    if (session.drafts.openDraft(sessionParams.sessionId)) return;
    const linkedHostId = sessionHostId;
    if (linkedHostId && serverConnections.readinessFor(linkedHostId).readiness !== "ready") {
      const source = serverConnections.pairedSourceFor(linkedHostId, sessionLinkContext?.serverId());
      if (source) {
        session.openRoute({ name: "sessionRecord", params: { sessionId: sessionParams.sessionId, serverId: source, linkedHostId } });
        return;
      }
    }
    void resolveSessionLinkMeta(sessionParams, sessionLinkContext?.serverId()).then((meta) =>
      session.opening.resumeSession(meta),
    );
  }

  function openFileLink() {
    if (!fileRef || !session) return;
    if (projectFolder) requestFilePreview({ ...fileRef, tabId: assetContext?.tabId?.() ?? session.focusedChatTabId ?? session.activeTabId });
    else previewChatFile(fileRef, assetContext, session.focusedChatTabId ?? session.activeTabId);
  }

  function handleClick(e: MouseEvent) {
    const mediaKind = filePreviewMediaKind(fileRef?.path ?? href);
    if (mediaKind && session) {
      e.preventDefault();
      openMedia(mediaKind);
    } else if (assetId) {
      e.preventDefault();
      if (assetHref) localApi.openExternal(assetHref);
    } else if (linkRoute) {
      e.preventDefault();
      if (session) {
        session.openRoute(linkRoute, { sourceUrl: prSourceUrl });
      } else if (linkRoute.name === "work") {
        shell.openResource({ kind: "work", workId: linkRoute.params.workId, serverId: linkRoute.params.serverId });
      } else if (linkRoute.name === "task") {
        shell.openResource({ kind: "task", taskId: linkRoute.params.taskId, serverId: linkRoute.params.serverId });
      }
    } else if (sessionParams) {
      e.preventDefault();
      openSessionLink();
    } else if (fileRef) {
      e.preventDefault();
      openFileLink();
    } else if (href) {
      e.preventDefault();
      localApi.openExternal(href);
    }
  }
</script>

{#snippet fileLabel()}{#if codeFileLabel !== null}{codeFileLabel}{:else}{@render children?.()}{/if}{#if fileRef?.line}<span class="solus-token__line-number">:{fileRef.line}</span>{/if}{/snippet}

{#if isPlanRef && linkRoute}
  <button
    type="button"
    onclick={handleClick}
    class={tokenClassName(VARIANT_FOR[planStatus])}
    data-solus-reference={reference}
  ><span class="solus-token__icon">
      {#if planStatus === "accepted"}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
      {:else if planStatus === "rejected"}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
      {:else}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/></svg>
      {/if}
</span><span>{@render children?.()}</span>
  </button>
{:else if isWorkRef && linkRoute}
  <button
    type="button"
    onclick={handleClick}
    class={tokenClassName('work')}
    data-solus-reference={reference}
  ><span class="solus-token__icon">
      <FileTextIcon size={12} />
</span><span>{@render children?.()}</span>
  </button>
{:else if isPrRef && linkRoute}
  <button
    type="button"
    onclick={handleClick}
    {@attach warmPrLink}
    class={tokenClassName('pr')}
    data-solus-reference={reference}
  ><span class="solus-token__icon">
      <GitPullRequestIcon size={12} />
</span><span>{@render children?.()}</span>
  </button>
{:else if sessionParams}
  <button
    type="button"
    onclick={handleClick}
    class={tokenClassName('session')}
    data-solus-reference={reference}
  ><span class="solus-token__icon">
      <ChatCircleDotsIcon size={12} />
</span><span>{#if sessionLabel}{sessionLabel}{:else}{@render children?.()}{/if}</span>
  </button>
{:else if (isTaskRef || isAutomationRef) && linkRoute}
  <button
    type="button"
    onclick={handleClick}
    class={tokenClassName(isTaskRef ? 'task' : 'automation')}
    data-solus-reference={reference}
  ><span class="solus-token__icon">
      {#if isTaskRef}<IssueOpenedIcon size={12} />{:else}<WorkflowIcon size={12} />{/if}
</span><span>{@render children?.()}</span>
  </button>
{:else if hostRef}
  {#snippet hostChip()}
    <span class="solus-token__icon">
      {#if hostSystem || isCloudHostRef}
        <HostOperatingSystemIcon os={hostSystem} cloud={isCloudHostRef} size={12} />
      {:else}
        <ServerIcon size={12} />
      {/if}
</span><span>{#if knownHost}{knownHost.label}{:else}{@render children?.()}{/if}</span>
  {/snippet}
  {#if session && knownHost}
    <button type="button" onclick={openHost} title={hostFacts} class={tokenClassName('host')} data-solus-reference={reference}>{@render hostChip()}</button>
  {:else}
    <span title={hostFacts} class={tokenClassName('host')} data-solus-reference={reference}>{@render hostChip()}</span>
  {/if}
{:else if fileRef}
  <FileChipMenu path={fileRef.path}>
  {#snippet chip(trigger)}
  <button
    {...trigger}
    type="button"
    class={tokenClassName("file")}
    use:fileDrag={() => {
      const serverId = assetContext?.serverId();
      return serverId && fileRef
        ? { serverId, path: fileRef.path, ctx: assetContext?.ctx() }
        : null;
    }}
    data-solus-reference={fileReference}
    title={fileLinkTooltip(fileRef?.path ?? "", fileRef?.line, fileLinkWorkingDirectory)}
    onclick={handleClick}
  ><span class="solus-token__icon">
      <FileIcon path={projectFolder ? `${projectFolder}/` : (fileRef?.path ?? "")} size={12} />
</span><span>{#if fileCopyParts}<span class="solus-token__copy-only">{fileCopyParts.open}</span><span class={fileCopyParts.isLabelCopied ? undefined : "solus-token__shown-only"}>{@render fileLabel()}</span><span class="solus-token__copy-only">{fileCopyParts.close}</span>{/if}</span>
  </button>
  {/snippet}
  </FileChipMenu>
{:else}
  {#snippet linkContents()}
    {#if webIcon}<span class="mr-[0.3em] inline-flex size-[0.85em] items-center justify-center align-[-0.125em] text-(--solus-text-primary) [&>svg]:block [&>svg]:size-full" aria-hidden="true">
      {#if webIcon.kind === "github"}
        <Icon icon="simple-icons:github" width="100%" height="100%" />
      {:else if faviconUrl && !failedFaviconUrls.has(faviconUrl)}
        <img
          class="block size-full rounded-sm object-contain"
          src={faviconUrl}
          alt=""
          width="12"
          height="12"
          loading="lazy"
          referrerpolicy="no-referrer"
          onerror={({ currentTarget }) => {
            if (currentTarget instanceof HTMLImageElement) failedFaviconUrls.add(currentTarget.src);
          }}
        />
      {:else}
        <GlobeIcon size="100%" />
      {/if}
    </span><span class="text-wrap">{@render children?.()}</span>
    {:else}
      {@render children?.()}
    {/if}
  {/snippet}
  <a
    href={assetId ? assetHref || undefined : href}
    {title}
    class="solus-link mx-[0.15em]"
    class:text-nowrap={webIcon !== null}
    onclick={handleClick}
    {@attach warmPrLink}
  >
    {@render linkContents()}
  </a>
{/if}
