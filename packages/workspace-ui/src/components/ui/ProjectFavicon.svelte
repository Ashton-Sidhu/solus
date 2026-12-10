<script lang="ts">
  import {
    Folder as FolderIcon,
    MessageCircle as ChatIcon,
  } from "@lucide/svelte";
  import { projectIconSourceOf } from "@solus/client-core/project-icon";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { isChat } from "@solus/contracts/chat";
  import { projectMark } from "@solus/contracts/project-badge";
  import { hostPathBaseName, isAbsoluteHostPath } from "@solus/contracts/host-path";
  import { CHATS_GROUP_KEY, foldersStore } from "../../contexts/projects/folders.store.svelte";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import ProjectBadge from "../projects/ProjectBadge.svelte";
  import ProjectTile from "./ProjectTile.svelte";

  let {
    projectKey,
    projectId = null,
    class: className = "size-3.5",
  }: {
    projectKey: string;
    projectId?: string | null;
    class?: string;
  } = $props();

  const inChat = $derived(isChat(projectKey) || projectKey === CHATS_GROUP_KEY);
  const checkout = $derived(inChat ? null : foldersStore.checkoutFor(projectKey));
  const resolvedServerId = $derived(
    checkout ? serverConnections.resolveId(checkout.serverId) : "",
  );
  const projectRoot = $derived(checkout?.projectRoot ?? "");
  const hasRoot = $derived(isAbsoluteHostPath(projectRoot));
  const name = $derived(hasRoot ? hostPathBaseName(projectRoot) : "");
  const mark = $derived(projectMark({ name }));
  const project = $derived(projectId ? projectsStore.projectOf(projectId) : undefined);
</script>

<span
  class="relative inline-flex flex-shrink-0 items-center justify-center {className}"
>
  {#if inChat}
    <ChatIcon size="100%" class="text-(--solus-text-tertiary)" />
  {:else if project}
    <ProjectBadge source={projectIconSourceOf(project)} />
  {:else if mark.letters}
    <ProjectTile
      {mark}
      folders={[{ name, places: resolvedServerId ? [{ serverId: resolvedServerId, path: projectRoot }] : [], container: false }]}
    />
  {:else}
    <FolderIcon size="100%" class="text-(--solus-text-tertiary)" />
  {/if}
</span>
