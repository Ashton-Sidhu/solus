type RouteConnectionState = "available" | "connecting" | "reconnecting" | "connected" | "offline";
type RouteLoadStatus = "live" | "synchronizing" | "empty";

export function threadRouteIsHydrating(input: {
  readonly isLoadingConnections: boolean;
  readonly environmentRegistered: boolean;
  readonly localCacheRead: boolean;
  readonly connectionState: RouteConnectionState;
  readonly shellStatus: RouteLoadStatus;
  readonly shellHasError: boolean;
  readonly detailStatus: RouteLoadStatus;
  readonly detailHasError: boolean;
}): boolean {
  if (input.shellHasError || input.detailHasError) {
    return false;
  }
  if (input.isLoadingConnections) {
    return true;
  }
  if (!input.environmentRegistered) {
    return false;
  }
  if (!input.localCacheRead) {
    return true;
  }
  if (input.connectionState === "available" || input.connectionState === "offline") {
    return false;
  }
  return (
    input.connectionState === "connecting" ||
    input.connectionState === "reconnecting" ||
    input.shellStatus === "synchronizing" ||
    (input.connectionState === "connected" && input.shellStatus === "empty") ||
    input.detailStatus === "synchronizing" ||
    (input.connectionState === "connected" && input.detailStatus === "empty")
  );
}
