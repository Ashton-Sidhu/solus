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
  import { isRunOnHostLocked, shouldShowRunOnPicker } from "../servers/run-on";
  import SessionChip from "../pickers/SessionChip.svelte";
  import StatusBarControls from "../layout/StatusBarControls.svelte";
  import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";
  import { unsupportedOnHost } from "@solus/client-core/host-capabilities";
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
    paneId?: string;
    isPrimary?: boolean;
    draftId?: string;
    run?: RunConfig;
    onRun?: (next: RunConfig) => void;
    selection?: PickerSelection;
    onAttachFile: () => void;
    onTakePhoto: () => void;
    onAttachSecret?: () => void;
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
    paneId,
    draftId,
    isPrimary = false,
    run,
    onRun,
    selection = $bindable(),
    onAttachFile,
    onTakePhoto,
    onAttachSecret,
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
  const canAttachSecrets = $derived(mayAttach && !suggestsOnly && hostCapabilities?.vaultSecretFiles === true);
  const runLocked = $derived(readOnly || suggestsOnly);
  const hostPicker = $derived.by(() => {
    if (runLocked) return null;
    if (tabId && sess?.forked && !isRunOnHostLocked(sess)) {
      const sourceId = tabId;
      return {
        sourceId,
        run: sess.run,
        onRun: (next: RunConfig) => session.runHosts.change(sourceId, next.location),
      };
    }
    return !tabId && chatSourceId && run && onRun ? { sourceId: chatSourceId, run, onRun } : null;
  });
  const offersHosts = $derived(
    !!hostPicker && shouldShowRunOnPicker({
      connectedRemoteIds: serversStore.connectedRemotes.map((host) => host.id),
      localHostId: hosts.device?.id ?? null,
      selectedHostId: serverId,
    }),
  );
  let runOnOpen = $state(false);
  let addButton = $state<HTMLButtonElement | null>(null);

  function addProject(anchor: HTMLElement) {
    window.dispatchEvent(new CustomEvent("solus:add-project", { detail: { sourceId: chatSourceId, anchor } }));
  }

  async function attachFolder() {
    const sourceId = folderSourceId;
    const folderHostId = serverId;
    if (!sourceId || !canPickFolder || readOnly || !active || isRunning) return;
    const ctx = session.ctxFor(sourceId);
    try {
      const folder = await session.apiFor(sourceId).pickAttachmentFolder(ctx.session.workingDirectory);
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
    onAttachSecret={canAttachSecrets ? onAttachSecret : null}
    onAddProject={chatSourceId && !suggestsOnly && hosts.get(serverId).me.may("host.projects.read") ? addProject : null}
    bind:triggerEl={addButton}
    onRunOn={offersHosts ? () => (runOnOpen = true) : null}
    runOnLabel={offersHosts ? hostLabel : null}
    {tabId}
    disabled={suggestsOnly ? !canAttachFiles : isRunning}
    attachDisabled={!canAttachFiles}
    {attachNote}
  />
  <div class="h-4 w-px shrink-0 bg-(--solus-container-border)" aria-hidden="true"></div>
  <div class="flex min-w-0 items-center {runLocked && !readOnly ? 'opacity-50' : ''}" inert={runLocked}>
    <SessionChip {tabId} {draftId} {isPrimary} {run} {onRun} allowPermissionMode bind:selection returnFocusOnClose class="border-0" />
  </div>
  {#if hostPicker && offersHosts}
    <RunOnPicker
      run={hostPicker.run}
      requesterId={hostPicker.sourceId}
      onRun={hostPicker.onRun}
      onDismiss={() => requestInputFocus({ tabId })}
      variant="menu"
      {paneId}
      anchor={addButton}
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
