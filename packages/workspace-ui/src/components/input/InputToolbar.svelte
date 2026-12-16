<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    getWorkspaceContext,
    getClientShellContext,
    hosts,
    serversStore,
  } from "../../contexts";
  import type { RunConfig } from "@solus/contracts/types";
  import type { PickerSelection } from "../pickers/lib/picker-selection";
  import { canInsertAttachmentPath } from "./lib/attachment-path";
  import ComposerAddMenu from "./ComposerAddMenu.svelte";
  import RunOnPicker from "../servers/RunOnPicker.svelte";
  import { shouldShowRunOnPicker } from "../servers/run-on";
  import SessionChip from "../pickers/SessionChip.svelte";
  import StatusBarControls from "../layout/StatusBarControls.svelte";
  import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";
  import { unsupportedOnHost } from "@solus/client-core/host-capabilities";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { hostPolicy } from "@solus/client-core/host-policy";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { runHost } from "../../contexts/workspace/run-location";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";

  interface Props {
    active: boolean;
    spacious?: boolean;
    showDestination?: boolean;
    tabId?: string;
    isPrimary?: boolean;
    draftId?: string;
    run?: RunConfig;
    onRun?: (next: RunConfig) => void;
    selection?: PickerSelection;
    onAttachFile: () => void;
    onTakePhoto: () => void;
    onScreenshot?: (() => void) | null;
    trailingActions?: Snippet;
    chatSourceId?: string | null;
    readOnly?: boolean;
    suggestsOnly?: boolean;
  }
  let {
    active,
    spacious = false,
    showDestination = true,
    tabId,
    draftId,
    isPrimary = false,
    run,
    onRun,
    selection = $bindable(),
    onAttachFile,
    onTakePhoto,
    onScreenshot,
    trailingActions,
    chatSourceId = null,
    readOnly = false,
    suggestsOnly = false,
  }: Props = $props();

  const session = getWorkspaceContext();
  const clientShell = getClientShellContext();
  const sess = $derived(tabId ? session.sessionFor(tabId) : undefined);
  const isRunning = $derived(
    sess?.status === "running" || sess?.status === "connecting",
  );
  const serverId = $derived(runHost(sess?.run) ?? runHost(run) ?? LOCAL_SERVER_ID);
  const hostLabel = $derived(hosts.get(serverId).name ?? "this host");
  const hostCapabilities = $derived(hosts.get(serverId)?.capabilityRecord);
  const folderSourceId = $derived(tabId ?? draftId);
  const canPickFolder = $derived(
    !!folderSourceId && clientShell.supportsLocalAttachments &&
      hostPolicy.isClientMachine(serverId) && hostCapabilities?.desktopHandlers === true &&
      hosts.get(serverId).me.may("host.local.window"),
  );
  const mayAttach = $derived(canDriveSession(serverId, sess?.id, "drive.attach"));
  const canAttachFiles = $derived(mayAttach && (hostCapabilities?.attachUpload === true ||
    (!!hostCapabilities && clientShell.supportsLocalAttachments && !suggestsOnly &&
      hosts.get(serverId).me.may("host.local.window") && canInsertAttachmentPath(serverId, sess?.run ?? run, sess))));
  const attachNote = $derived(
    hostCapabilities === undefined
      ? "Checking file attachment support…"
      : canAttachFiles
        ? null
        : !mayAttach
          ? "The link does not allow files."
          : unsupportedOnHost("File attachments", hostLabel),
  );
  const runLocked = $derived(readOnly || suggestsOnly);
  const chatRun = $derived(chatSourceId ? (run ?? sess?.run ?? null) : null);

  const chatHostId = $derived(chatRun ? runHost(chatRun) : null);
  const chatOffersHosts = $derived(
    !tabId &&
      !!chatHostId &&
      shouldShowRunOnPicker({
        connectedRemoteIds: serversStore.connectedRemotes.map((host) => host.id),
        localHostId: hosts.device?.id ?? null,
        selectedHostId: chatHostId,
      }),
  );
  const chatHostLabel = $derived(
    chatOffersHosts && chatHostId ? (hosts.get(chatHostId).name ?? "This host") : null,
  );
  let runOnOpen = $state(false);
  let runOnAnchor = $state<HTMLElement | null>(null);

  function openRunOn(anchor: HTMLElement) {
    runOnAnchor = anchor;
    runOnOpen = true;
  }

  function addProject(anchor: HTMLElement) {
    window.dispatchEvent(new CustomEvent("solus:add-project", { detail: { sourceId: chatSourceId, anchor } }));
  }

  async function attachFolder() {
    const sourceId = folderSourceId;
    const folderHostId = serverId;
    const api = serverConnections.localHostApi();
    if (!sourceId || !canPickFolder || !api || readOnly || !active || isRunning) return;
    const ctx = session.ctxFor(sourceId);
    try {
      const folder = await api.pickAttachmentFolder(ctx.session.workingDirectory);
      const currentRun = session.runFor(sourceId);
      if (!folder || !currentRun || !hostPolicy.isClientMachine(runHost(currentRun))) return;
      session.addAttachments([{ ...folder, hostPath: folder.path, hostServerId: folderHostId }], sourceId);
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : "Could not attach the folder.");
    } finally {
      if (active && folderSourceId === sourceId) requestInputFocus({ tabId });
    }
  }

</script>

<div
  data-testid="input-toolbar"
  class="flex flex-1 min-w-0 items-center gap-1 {spacious
    ? 'editor-input-toolbar text-workspace-chrome [&_button]:text-[length:inherit]'
    : ''} {readOnly ? 'opacity-50' : ''}"
  inert={readOnly}
>
  <ComposerAddMenu
    {onAttachFile}
    onTakePhoto={typeof navigator.mediaDevices?.getUserMedia === "function" ? onTakePhoto : null}
    onAttachFolder={canPickFolder && !suggestsOnly ? attachFolder : null}
    onScreenshot={suggestsOnly ? null : onScreenshot}
    onAddProject={chatSourceId && !suggestsOnly && (hosts.get(chatHostId)?.me.may("host.projects.read") ?? true) ? addProject : null}
    onRunOn={chatOffersHosts && !suggestsOnly ? openRunOn : null}
    runOnLabel={chatHostLabel}
    {isPrimary}
    disabled={suggestsOnly ? !canAttachFiles : isRunning}
    attachDisabled={!canAttachFiles}
    {attachNote}
  />
  <div class="h-4 w-px shrink-0 bg-(--solus-container-border)" aria-hidden="true"></div>
  <div class="flex min-w-0 items-center {runLocked && !readOnly ? 'opacity-50' : ''}" inert={runLocked}>
    <SessionChip {tabId} {draftId} {isPrimary} {run} {onRun} allowPermissionMode bind:selection returnFocusOnClose class="border-0" />
  </div>
  {#if chatSourceId && chatRun && chatOffersHosts && onRun}
    <RunOnPicker
      run={chatRun}
      requesterId={chatSourceId}
      {onRun}
      variant="menu"
      anchor={runOnAnchor}
      bind:open={runOnOpen}
    />
  {/if}

  <div class="ml-auto flex min-w-0 items-center" inert={suggestsOnly}>
    <StatusBarControls
      {active}
      {showDestination}
      sourceId={tabId ?? draftId}
      {isPrimary}
      {trailingActions}
    />
  </div>
</div>
