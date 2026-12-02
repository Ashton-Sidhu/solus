<script lang="ts">
  import { untrack } from "svelte";
  import {
    Folder as FolderIcon,
    MessageCircle as ChatIcon,
  } from "@lucide/svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { isChat } from "@solus/contracts/chat";
  import { CHATS_GROUP_KEY, projectsStore } from "../../contexts/projects/projects.store.svelte";
  import { codebasesStore } from "../../contexts/codebases/codebases.store.svelte";
  import { getSurfaceContext } from "../../contexts/app/surface-context.svelte";
  import { projectFaviconResolver } from "../../lib/project-favicon";
  import { hostPathBaseName, isAbsoluteHostPath } from "@solus/contracts/host-path";
  import { projectBadgeColors, projectInitials } from "@solus/contracts/project-badge";
  import { codebaseMark } from "@solus/contracts/codebase-badge";
  import CodebaseBadge from "../codebases/CodebaseBadge.svelte";

  let {
    projectKey,
    codebaseId = null,
    class: className = "size-3.5",
  }: {
    /** The project, as `projectsStore` keys it. Never a bare path: a path
     *  names a folder on one host only. */
    projectKey: string;
    /** The codebase of the session the mark is for (docs/plans/codebases.md).
     *  The mark is then the codebase's own badge, not the mark of one of its
     *  projects. A codebase this client does not know shows the project. */
    codebaseId?: string | null;
    class?: string;
  } = $props();

  const session = getSurfaceContext();
  // A chat has no project, so it has no project icon.
  const inChat = $derived(isChat(projectKey) || projectKey === CHATS_GROUP_KEY);
  // The favicon is a file in one checkout of the project: a host and a folder
  // on it, both from that host's own project list.
  const checkout = $derived(inChat ? null : projectsStore.checkoutFor(projectKey));
  const resolvedServerId = $derived(
    checkout ? serverConnections.resolveId(checkout.serverId) : "",
  );
  const projectRoot = $derived(checkout?.projectRoot ?? "");
  const hasRoot = $derived(isAbsoluteHostPath(projectRoot));
  const requestKey = $derived(`${resolvedServerId}\0${projectRoot}`);
  // A project with no favicon wears its initials on its own colour, so
  // projects tell apart at a glance in every place that shows one.
  const projectName = $derived(hasRoot ? hostPathBaseName(projectRoot) : "");
  const initials = $derived(projectInitials(projectName));
  const badgeLight = $derived(projectBadgeColors(projectName, "light"));
  const badgeDark = $derived(projectBadgeColors(projectName, "dark"));
  // A codebase wears its own badge: the colour and icon that a person chose,
  // else its initials on a colour from its name. A session whose codebase was
  // deleted, or one this client has not read, shows its project: a session
  // with a deleted codebase has none (docs/plans/codebases.md decision 5).
  const codebase = $derived(codebaseId ? codebasesStore.codebaseOf(codebaseId) : undefined);
  const inCodebase = $derived(!!codebase);
  let source = $state<{
    key: string;
    status: "pending" | "ready";
    url: string | null;
  }>({ key: "", status: "pending", url: null });

  $effect(() => {
    const key = requestKey;
    const faviconServerId = resolvedServerId;
    const root = projectRoot;
    if (inChat || inCodebase || !hasRoot || !faviconServerId) {
      source = { key, status: "ready", url: null };
      return;
    }

    source = { key, status: "pending", url: null };
    let cancelled = false;
    const resolution = untrack(() => projectFaviconResolver.resolve({
        serverId: faviconServerId,
        projectRoot: root,
        origin: serverConnections.httpOriginFor(faviconServerId),
        api: serverConnections.apiFor(faviconServerId),
        ctx: session.ctxForDirectory(root),
      }));
    void resolution.then((url) => {
        if (!cancelled) source = { key, status: "ready", url };
      })
      .catch(() => {
        if (!cancelled) source = { key, status: "ready", url: null };
      });
    return () => {
      cancelled = true;
    };
  });
</script>

<span
  class="relative inline-flex flex-shrink-0 items-center justify-center {className}"
>
  {#if inChat}
    <ChatIcon size="100%" class="text-(--solus-text-tertiary)" />
  {:else if codebase}
    <CodebaseBadge mark={codebaseMark(codebase)} />
  {:else}
    {#if !hasRoot || (source.key === requestKey && source.status === "ready" && !source.url)}
      {#if initials}
        <span
          class="flex size-full items-center justify-center rounded-[22%] bg-(--badge-light-bg) text-(--badge-light-fg) [container-type:size] dark:bg-(--badge-dark-bg) dark:text-(--badge-dark-fg)"
          style="--badge-light-bg:{badgeLight.background};--badge-light-fg:{badgeLight.foreground};--badge-dark-bg:{badgeDark.background};--badge-dark-fg:{badgeDark.foreground}"
          aria-hidden="true"
        >
          <!-- Sized against the badge, so one badge reads at 13px and at 16px;
               trimmed to its capitals so flex centres the ink, not the line box. -->
          <span class="text-[length:48cqh] leading-none font-semibold tracking-tight [text-box:trim-both_cap_alphabetic]">{initials}</span>
        </span>
      {:else}
        <FolderIcon size="100%" class="text-(--solus-text-tertiary)" />
      {/if}
    {:else if source.key === requestKey && source.url}
      <img
        src={source.url}
        alt=""
        aria-hidden="true"
        class="absolute inset-0 size-full rounded-[0.1875rem] object-contain"
        onerror={() => (source = { key: requestKey, status: "ready", url: null })}
      />
    {/if}
  {/if}
</span>
