export function opensBesideConversation(
  deploy: { serverId: string; sessionId: string },
  leading: { sessionId: string; serverId: string } | null,
): boolean {
  return leading !== null && leading.sessionId === deploy.sessionId && leading.serverId === deploy.serverId
}
