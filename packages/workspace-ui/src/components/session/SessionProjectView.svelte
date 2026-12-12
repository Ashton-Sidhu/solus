<script lang="ts">
  import { CHATS_GROUP_KEY, foldersStore, getSessionSidebarStore, getWorkspaceContext, hosts } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { carriesSessionDrag, readSessionDrag } from "../../lib/session-drag";
  import { folderMovePath } from "./lib/workspace-destinations";
  import { openChatDraft } from "../../contexts/workspace/new-chat";
  import { requestInputFocus } from "../../lib/inputFocus";
  import ProjectFolderContextMenu from "./ProjectFolderContextMenu.svelte";
  import SidebarFolderHeader from "./SidebarFolderHeader.svelte";
  import SidebarList, { type SidebarListShared } from "./SidebarList.svelte";
  import { SidebarFolderState } from "./lib/sidebar-folder-state.svelte";
  import type { SidebarListInput } from "./lib/sidebar-list-items";
  import { buildProjectListItems, type SidebarFolder } from "./lib/sidebar-project-folders";

  interface Props {
    input: SidebarListInput;
    list: SidebarListShared;
    isSearching: boolean;
    onSessionSelect?: () => void;
  }
  let { input, list, isSearching, onSessionSelect }: Props = $props();

  const session = getWorkspaceContext();
  const sidebarStore = getSessionSidebarStore();
  const folders = new SidebarFolderState(globalThis.localStorage ?? null);

  const items = $derived(
    buildProjectListItems({
      drafts: input.drafts,
      sessions: [...input.sessions, ...input.working],
      shared: input.shared,
      pinned: input.pinned,
      cloud: input.cloud,
      snoozed: input.snoozed,
      completed: input.completed,
      isSharedOpen: input.isSharedOpen,
      isCloudOpen: input.isCloudOpen,
      isSnoozedOpen: input.isSnoozedOpen,
      isCompletedOpen: input.isCompletedOpen,
      shelfRevealRowId: input.shelfRevealRowId,
      projects: sidebarStore.projectFilterChoices,
      folderView: (folderKey) => {
        if (isSearching) return "search";
        if (!folders.isOpen(folderKey)) return "closed";
        return folders.showsAllSessions(folderKey) ? "all" : "preview";
      },
      nestedSessionsFor: (row) => sidebarStore.nestedSessionsFor(row),
      sentAt: (row) => sidebarStore.sentAtFor(row),
    }),
  );

  let folderMenu = $state<{ folder: SidebarFolder; x: number; y: number } | null>(null);

  const source = $derived.by(() => {
    const key = list.rowReorder?.sourceKey;
    if (!key) return null;
    const item = items.find((item) => item.kind === "session" && item.session.key === key);
    if (item?.kind !== "session" || item.session.isCloudCopy) return null;
    const row = item.session;
    const sessionId = sidebarStore.sessionIdOfRow(row);
    const serverId = row.serverId;
    if (!sessionId || !serverId || !hosts.get(serverId).supports("sessionWorkspace") ||
      !canDriveSession(serverId, sessionId, "edit")) return null;
    return { row, sessionId, serverId };
  });

  function dragOnFolder(event: DragEvent, folder: SidebarFolder) {
    const drag = list.rowReorder;
    if (!drag || !source || !carriesSessionDrag(event.dataTransfer)) return;
    const { row, sessionId, serverId } = source;
    const destinationPath = folderMovePath(row, folder.key, foldersStore.checkoutsOf(folder.key));
    event.stopPropagation();
    drag.pending = null;
    drag.isPlacing = false;
    if (!destinationPath) return;
    event.preventDefault();
    if (event.type === "dragover") {
      drag.folderKey = folder.key;
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      return;
    }
    const references = readSessionDrag(event.dataTransfer);
    drag.end();
    if (references.length !== 1 || references[0].sessionId !== sessionId || references[0].serverId !== serverId) return;
    session.ui.sessionWorkspace = { sessionId, serverId, destinationPath };
  }

  function newSessionIn(folder: SidebarFolder): (() => void) | undefined {
    if (folder.key === CHATS_GROUP_KEY) {
      return () => {
        openChatDraft(session, "click");
        onSessionSelect?.();
      };
    }
    const project = folder.project;
    if (!project || folder.key === "~" || !project.available) return undefined;
    if (!hosts.get(project.serverId).me.may("host.sessions.start")) return undefined;
    return () => {
      session.drafts.openSessionDraft({ freshTask: true, serverId: project.serverId, via: "click" }, project.projectKey);
      requestInputFocus();
      onSessionSelect?.();
    };
  }

  function pathOf(folder: SidebarFolder): string | undefined {
    return folder.key === CHATS_GROUP_KEY || folder.key === "~" ? undefined : folder.project?.projectKey;
  }

  function openFolderMenu(event: MouseEvent, folder: SidebarFolder) {
    event.preventDefault();
    event.stopPropagation();
    if (!newSessionIn(folder) && !pathOf(folder)) return;
    folderMenu = { folder, x: event.clientX, y: event.clientY };
  }
</script>

{#snippet folderHeader(folder: SidebarFolder)}
  <SidebarFolderHeader
    {folder}
    prCount={sidebarStore.prSessionCount(folder.members)}
    isDropTarget={list.rowReorder?.folderKey === folder.key}
    onDrag={(event) => dragOnFolder(event, folder)}
    onLeave={() => {
      if (list.rowReorder?.folderKey === folder.key) list.rowReorder.folderKey = null;
    }}
    onToggle={() => folders.toggle(folder.key)}
    onNewSession={newSessionIn(folder)}
    onContextMenu={(event) => openFolderMenu(event, folder)}
  />
{/snippet}

<SidebarList
  {...list}
  {items}
  {folderHeader}
  onFolderOpenChange={(folderKey, isOpen) => folders.setOpen(folderKey, isOpen)}
  onToggleSessionPreview={(folderKey) => folders.toggleSessionPreview(folderKey)}
/>

{#if folderMenu}
  {@const menuFolder = folderMenu.folder}
  <ProjectFolderContextMenu
    x={folderMenu.x}
    y={folderMenu.y}
    onNewSession={newSessionIn(menuFolder)}
    path={pathOf(menuFolder)}
    onClose={() => (folderMenu = null)}
  />
{/if}
