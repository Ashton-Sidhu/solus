import { readUploadAttachmentId } from "@solus-mobile/features/files/lib/upload-attachment-id";
import { projectContext } from "@solus-mobile/features/conversation/lib/ipc-context";
import { solus } from "../../runtime";

export async function attachmentUrl(hostId: string, id: string, name?: string) {
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready" || !solus.connections.may(hostId, "host.files.read")) return null;
  const generation = connection.state.sessionGeneration;
  const scope = solus.sessionCache.scope();
  const uploaded = readUploadAttachmentId(id);
  const ctx = projectContext("~", solus.account.organizationId);
  if (uploaded) ctx.session.sessionId = uploaded.sessionId;
  const signed = uploaded
    ? await connection.api.assetCreateUrl(ctx, { path: uploaded.path })
    : await connection.api.assetCreateUrl(undefined, { assetId: id, name });
  if (
    solus.connections.connection(hostId) !== connection ||
    connection.state.sessionGeneration !== generation ||
    solus.sessionCache.scope() !== scope
  )
    return null;
  return new URL(signed.relativeUrl, new URL(connection.transport.serverUrl).origin).toString();
}
