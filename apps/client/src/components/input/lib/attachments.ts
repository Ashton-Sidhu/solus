import type { WorkspaceContext } from '@solus/workspace-ui/contexts/workspace/workspace.context.svelte'
import { serversStore } from '@solus/workspace-ui/contexts/connections/servers.store.svelte'
import { serverConnections } from '@solus/client-core/server-connections'
import { unsupportedOnHost } from '@solus/client-core/host-capabilities'
import { pickFiles } from '@solus/client-core/file-picker'
import { toasts } from '@solus/workspace-ui/lib/toasts'
import { attachmentUploads, uploadFileObjects } from '@solus/workspace-ui/components/input/lib/attachment-uploads.svelte'
import { runHost } from '@solus/workspace-ui/contexts/workspace/run-location'

export function createWebAttachments(session: WorkspaceContext) {
  async function attach(sourceId: string | undefined, files?: File[]) {
    const targetId = sourceId ?? session.focusedSourceId ?? session.activeTabId;
    const prompt = targetId ? session.inputFor(targetId) : session.currentInput;
    const serverId = (targetId ? runHost(session.runFor(targetId)) : undefined)
      ?? serverConnections.runOnHostId();
    if (!serverId) return;
    const api = serverConnections.apiFor(serverId);
    const ctx = targetId ? session.ctxFor(targetId) : session.ctx;
    const refuseHost = () => {
      const hostLabel = serversStore.hostFor(serverId)?.label
        ?? serverConnections.connectionFor(serverId)?.target.label ?? 'this host';
      toasts.info(unsupportedOnHost('File attachments', hostLabel));
    };
    const knownCapabilities = serverConnections.cachedCapabilitiesFor(serverId);
    if (knownCapabilities && knownCapabilities.attachUpload !== true) {
      refuseHost();
      return;
    }
    const picking = files ? Promise.resolve(files) : pickFiles();
    const finish = attachmentUploads.beginPreparation(serverId, ctx);
    try {
      const capabilities = knownCapabilities ?? await serverConnections.capabilitiesFor(serverId);
      if (capabilities.attachUpload !== true) {
        refuseHost();
        return;
      }
      const picked = await picking;
      for (const file of picked) {
        try {
          const uploaded = await uploadFileObjects(api, ctx, serverId, [file]);
          prompt.attachments.push(...uploaded);
        } catch (error) {
          toasts.error(error instanceof Error ? error.message : "Couldn't attach file");
        }
      }
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : "Couldn't attach files");
    } finally {
      finish();
    }
  }

  return {
    attachFile: (sourceId?: string) => attach(sourceId),
    attachFiles: (files: File[], sourceId?: string) => files.length ? attach(sourceId, files) : Promise.resolve(),
  };
}
