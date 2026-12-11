import { useListened } from "@solus-mobile/app/app-context";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { solus } from "../../runtime";
import { isWaitingForSessionList } from "@solus-mobile/features/workspace/hosts-state";
import { basename } from "./filePath";

export function firstRouteParam(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first === undefined || first.trim().length === 0 ? null : first;
}

function normalizeRoutePath(value: string | string[] | undefined): string | null {
  const path = Array.isArray(value) ? value.join("/") : value;
  if (path === undefined || path.trim().length === 0) {
    return null;
  }
  return path;
}

export function normalizeRouteLine(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function useSessionCheckout(hostId: string | null, sessionId: string | null) {
  const record = useListened(solus.threads.changes, () =>
    hostId && sessionId ? solus.threads.thread(hostId, sessionId)?.record : undefined,
  );
  const isWaiting = useListened(
    solus.threads.changes,
    () => !!hostId && !!sessionId && isWaitingForSessionList(solus.threads.stateOf(hostId)),
  );
  return { cwd: record?.cwd || record?.projectPath, isWaiting: isWaiting && !record };
}

export function useThreadFilesWorkspace(params: {
  readonly environmentId?: string | string[];
  readonly threadId?: string | string[];
  readonly cwd?: string | string[];
  readonly projectName?: string | string[];
  readonly path?: string | string[];
}) {
  const routeHostId = firstRouteParam(params.environmentId);
  const routeSessionId = firstRouteParam(params.threadId);
  const routeCwd = firstRouteParam(params.cwd);
  const routeProjectName = firstRouteParam(params.projectName);
  const checkout = useSessionCheckout(routeHostId, routeSessionId);
  const cwd = routeCwd ?? checkout.cwd ?? null;
  return {
    cwd,
    environmentId: routeHostId ? routeHostId : null,
    projectName: routeProjectName ?? (cwd ? basename(cwd) : "Files"),
    relativePath: normalizeRoutePath(params.path),
    waitingForCheckout: !cwd && checkout.isWaiting,
    threadId: routeSessionId ? routeSessionId : null,
  };
}

export function FilesUnavailable({
  title,
  detail,
  onBack,
}: {
  title?: string;
  detail?: string;
  onBack: () => void;
}) {
  const gt = useGT();
  return (
    <View className="flex-1 bg-sheet">
      <AppBar
        title={gt("Files", { $context: "screen title, workspace files" })}
        onBack={onBack}
        onBackToList={onBack}
        hideBottomBorder
      />
      <ScreenContent>
        <View className="flex-1 items-center justify-center px-6">
          <EmptyState
            title={title ?? gt("Files unavailable")}
            detail={detail ?? gt("This thread does not have an active workspace path.")}
          />
        </View>
      </ScreenContent>
    </View>
  );
}
