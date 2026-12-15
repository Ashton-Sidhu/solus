import { hosts } from "@solus/workspace-ui/contexts";

import { toasts } from "@solus/workspace-ui/lib/toasts";

import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";
import { serverConnections } from "@solus/client-core/server-connections";
import { dictationInsertion } from "@solus/workspace-ui/components/input/lib/dictation-text";
import { pickFiles } from "@solus/client-core/file-picker";
import { canInsertAttachmentPath, localFileReference } from "@solus/workspace-ui/components/input/lib/attachment-path";
import { hostPolicy } from "@solus/client-core/host-policy";
import { unsupportedOnHost } from "@solus/client-core/host-capabilities";

import { desktopCaptureSupport } from "@solus/client-core/desktop-capture";

import { localApi } from "@solus/client-core/local-api";

import { attachmentUploads, uploadFileObjects, uploadLocalAttachments } from "@solus/workspace-ui/components/input/lib/attachment-uploads.svelte";

import type { createAppCore } from "@solus/workspace-ui/contexts/app/app-core";
import { runHost } from "@solus/workspace-ui/contexts/workspace/run-location";
type DesktopAppCore = ReturnType<typeof createAppCore>;

export function attachmentTarget(
  session: DesktopAppCore["session"],
  tabId?: string,
) {
  const targetTabId = tabId ?? session.focusedSourceId ?? session.activeTabId;
  const run = targetTabId
    ? session.runFor(targetTabId)
    : session.activeSession?.run;
  const serverId =
    runHost(run) ?? serverConnections.runOnHostId() ?? LOCAL_SERVER_ID;
  const ctx = targetTabId ? session.ctxFor(targetTabId) : session.ctx;
  return { targetTabId, serverId, ctx };
}

async function readLocalVideo(path: string): Promise<Blob> {
  const response = await fetch(`solus-local-video://local/?p=${encodeURIComponent(path)}`);
  if (!response.ok) throw new Error("Couldn't read the video.");
  return response.blob();
}

export function createDesktopAttachments(
  core: DesktopAppCore,
) {
  const { session } = core;
  const desktopHandlersAvailable = $derived(
    (hosts.device?.hasDesktopHandlers ?? false),
  );
  const captureSupport = desktopCaptureSupport(localApi.getPlatform());
  async function handleScreenshot(tabId?: string) {
    if (!desktopHandlersAvailable || !captureSupport.screenshot) return;
    const { targetTabId, serverId, ctx } = attachmentTarget(session, tabId);
    const finish = attachmentUploads.beginPreparation(serverId, ctx);
    const targetStillExists = () => {
      const current = attachmentTarget(session, targetTabId);
      if (current.serverId !== serverId) return false;
      return targetTabId ? !!session.runFor(targetTabId) : current.targetTabId === undefined;
    };
    try {
      const targetApi = serverConnections.apiFor(serverId);
      const capabilities = await serverConnections.capabilitiesFor(serverId);
      if (capabilities.attachUpload !== true) {
        toasts.info("This host cannot receive screenshots.");
        return;
      }
      const captureApi = serverConnections.localHostApi();
      if (!captureApi) throw new Error("The local desktop is not connected. Try again after it reconnects.");
      const result = await captureApi.takeScreenshot();
      if (!result) return;
      if (!targetStillExists()) return;
      const attachments = await uploadLocalAttachments(targetApi, ctx, serverId, [result],
            (path, mime) => localApi.readAttachmentBytes(path, mime), readLocalVideo);
      if (!targetStillExists()) return;
      session.addAttachments(attachments, targetTabId);
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : "Could not take a screenshot.");
    } finally {
      finish();
    }
  }

  async function handleAttachFile(tabId?: string, dropped?: File[]) {
    const { targetTabId, serverId, ctx } = attachmentTarget(session, tabId);
    const targetApi = serverConnections.apiFor(serverId);
    const prompt = targetTabId ? session.inputFor(targetTabId) : session.currentInput;
    const canUsePaths = () => !!targetTabId && session.inputFor(targetTabId) === prompt &&
      canInsertAttachmentPath(serverId, session.runFor(targetTabId), session.sessionFor(targetTabId));
    const finish = attachmentUploads.beginPreparation(serverId, ctx);
    try {
      const capabilities = await serverConnections.capabilitiesFor(serverId);
      if (capabilities.attachUpload !== true) {
        await insertPaths();
        return;
      }
      if (dropped) {
        await attachDropped(dropped);
        return;
      }
      if (hostPolicy.isClientMachine(serverId) || !serverConnections.localHostApi()) {
        const files = await targetApi.attachFiles(ctx);
        if (files?.length) prompt.attachments.push(...files);
        return;
      }
      const localFiles = await serverConnections.localHostApi()?.attachFiles();
      for (const file of localFiles ?? []) {
        try {
          const uploaded = await uploadLocalAttachments(
            targetApi, ctx, serverId, [file],
            (path, mime) => localApi.readAttachmentBytes(path, mime), readLocalVideo,
          );
          prompt.attachments.push(...uploaded);
        } catch (error) {
          toasts.error(error instanceof Error ? error.message : "Couldn't attach file");
        }
      }
    } catch (error) {
      toasts.error(
        error instanceof Error ? error.message : "Couldn't attach files",
      );
    } finally {
      finish();
    }

    async function insertPaths() {
      const message = unsupportedOnHost("File attachments", hosts.get(serverId).name ?? "this host");
      if (!canUsePaths() || (!dropped && !hosts.get(serverId).me.may("host.local.window"))) {
        toasts.info(message);
        return;
      }
      const files = dropped ?? await pickFiles();
      if (!canUsePaths()) return;
      const references = files.map(localFileReference).filter((ref) => ref !== null);
      if (references.length) prompt.text += dictationInsertion(references.join(" "), prompt.text);
      if (references.length !== files.length) toasts.info(message);
    }

    async function attachDropped(files: File[]) {
      for (const file of files) {
        try {
          const path = desktopHandlersAvailable && hostPolicy.isClientMachine(serverId) ? localApi.getPathForFile(file) : "";
          const attachments = path
            ? await targetApi.attachFilePaths([path], ctx)
            : await uploadFileObjects(targetApi, ctx, serverId, [file]);
          if (attachments) prompt.attachments.push(...attachments);
        } catch (error) {
          toasts.error(error instanceof Error ? error.message : "Couldn't attach file");
        }
      }
    }
  }

  return {
    handleScreenshot,
    handleAttachFile,
  };
}
