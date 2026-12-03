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
    /** The tab whose session these controls edit. Unset by a composer with no
     *  session yet, which supplies `run`/`onRun`/`selection` instead — the
     *  controls then edit that draft rather than borrowing the active tab's. */
    tabId?: string;
    /** This row belongs to the workspace's own composer, so dismissing a menu
     *  returns focus to it. */
    isPrimary?: boolean;
    /** The session draft these controls compose for, when there is no tab yet.
     *  The destination cluster is addressed by it, so it names the draft's own
     *  project, host, and branch rather than the workspace defaults. */
    draftId?: string;
    /** A session draft's run and the model selection over it. */
    run?: RunConfig;
    onRun?: (next: RunConfig) => void;
    selection?: PickerSelection;
    onAttachFile: () => void;
    onScreenshot?: (() => void) | null;
    /** Extra controls appended to the right cluster (web: push bell, logout). */
    trailingActions?: Snippet;
    /** The tab or draft id when this composes a chat that has not started. A
     *  chat has no destination strip (docs/plans/projectless-chat.md): its host
     *  choice sits in this row, and its project list opens from the + menu. */
    chatSourceId?: string | null;
    /** Editing is not permitted here (a viewer on a shared session). The row
     *  stays, so the bar keeps its shape, but every control in it is inert:
     *  the host would refuse a model, mode, or attachment change anyway. */
    readOnly?: boolean;
    /** The reader may only suggest (docs/plans/custom-roles.md §7): the run
     *  controls are inert, but files can go with the suggestion when the link
     *  allows `drive.attach`. */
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
  const hostLabel = $derived(
    serversStore.hostFor(serverId)?.label ??
      serverConnections.connectionFor(serverId)?.target.label ??
      "this host",
  );
  const hostCapabilities = $derived(hosts.get(serverId)?.capabilityRecord);
  const folderSourceId = $derived(tabId ?? draftId);
  const canPickFolder = $derived(
    !!folderSourceId && clientShell.supportsLocalAttachments &&
      hostPolicy.isClientMachine(serverId) && hostCapabilities?.desktopHandlers === true &&
      hosts.get(serverId).me.may("host.local.window"),
  );
  const mayAttach = $derived(canDriveSession(serverId, sess?.id, "drive.attach"));
  const canAttachFiles = $derived(hostCapabilities?.attachUpload === true && mayAttach);
  const attachNote = $derived(
    hostCapabilities === undefined
      ? "Checking file attachment support…"
      : canAttachFiles
        ? null
        : !mayAttach
          ? "The link does not allow files."
          : unsupportedOnHost("File attachments", hostLabel),
  );
  /** A reader who only suggests changes nothing about the run. */
  const runLocked = $derived(readOnly || suggestsOnly);
  const chatRun = $derived(chatSourceId ? (run ?? sess?.run ?? null) : null);

  // A chat's Run on list opens from the + menu, when there is a host to choose.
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
    chatOffersHosts && chatHostId ? (serversStore.hostFor(chatHostId)?.label ?? "This host") : null,
  );
  let runOnOpen = $state(false);
  let runOnAnchor = $state<HTMLElement | null>(null);

  function openRunOn(anchor: HTMLElement) {
    runOnAnchor = anchor;
    runOnOpen = true;
  }

  /** The chat's project list lives in its header, which has no strip to click. */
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

<!--
  Single input-bar toolbar row: add-files + model pill on the left, the
  project/server cluster pushed right (before the bar's mic/send). Fed to
  InputBar via its `leadingActions` slot so it shares the row with mic/send.

  The row is a declared disclosure ladder against the `composer` container, not a
  flexbox negotiation. Flexbox decides who shrinks and it decides badly: the
  model chip used to shrink past its own glyphs and paint over its neighbour
  while the send button was pushed off the card edge and clipped.

  Floor = text well + mic + send ≈ 9rem. Below it the composer is absent, not
  degraded, which is why mic and send appear in no rung here and must never be
  added to one — they are the reverse-state guarantee that you can always send
  and always stop dictating. Rungs, widest first:

    ≥ 34rem  everything
    < 34rem  context usage meter            (StatusBarControls)
    < 31rem  reasoning label on the chip    (SessionChip)
    < 25rem  status cluster                 (this file)
    < 22rem  model chip → brand glyph only  (SessionChip)

  The ladder opens higher than the row strictly needs, but not by much. It used
  to start at 30rem, which is already past the width where the meter paints over
  the mic — a rung that fires after the collision it exists to prevent is
  decoration. The meter is the rung to keep honest: 34rem is the first width at
  which it can leave without the row having looked crowded first, and everything
  else is spaced back from it.

  The model chip sheds its labels well before the row is in trouble: a chip
  whose glyph already says which model is on spends nothing by dropping the word
  beside it, and the width it returns is what keeps the project and branch chips
  readable a rung longer.

  Every rung hides; none unmounts. A control that unmounts loses its state and
  pays a re-mount on every frame of a pane drag. The same ladder serves wide,
  split-pane, and phone layouts because a container query does not care why it
  got narrow.
-->
<div
  data-testid="input-toolbar"
  class="flex flex-1 min-w-0 items-center gap-1 {spacious
    ? 'editor-input-toolbar text-workspace-chrome [&_button]:text-[length:inherit]'
    : ''} {readOnly ? 'opacity-50' : ''}"
  inert={readOnly}
>
  <ComposerAddMenu
    {onAttachFile}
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
    <!-- No button of its own: the chat's + menu opens this list above itself. -->
    <RunOnPicker
      run={chatRun}
      requesterId={chatSourceId}
      {onRun}
      variant="menu"
      anchor={runOnAnchor}
      bind:open={runOnOpen}
    />
  {/if}

  <!-- Rungs 1 and 4 live inside StatusBarControls, which hides its own readouts and
       keeps `trailingActions` — connection retry and push bell — reachable at
       every width. `ml-auto` is inert once a row overflows,
       which is why the ladder acts before the row can overflow, not after. -->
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
