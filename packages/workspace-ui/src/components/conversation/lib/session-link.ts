import type { SessionMeta } from "@solus/contracts/types";
import type { SessionLinkParams } from "@solus/contracts/session-link";
import { readSessionMeta } from "@solus/client-core/session-meta";

export async function resolveSessionLinkMeta(
  params: SessionLinkParams,
  sourceServerId?: string,
  resolve: typeof readSessionMeta = readSessionMeta,
): Promise<SessionMeta> {
  const serverId = params.serverId ?? sourceServerId;
  const meta = serverId
    ? await resolve(serverId, params.sessionId).catch(() => null)
    : null;
  if (meta?.cwd) return meta;
  return (
    meta ?? {
      provider: params.provider,
      sessionId: params.sessionId,
      slug: null,
      firstMessage: null,
      lastTimestamp: "",
      size: 0,
      cwd: params.cwd ?? "",
      projectPath: "",
      serverId,
    }
  );
}
