import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useListened } from "@solus-mobile/app/app-context";
import { solus } from "../../runtime";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { newTaskFlowKey } from "../threads/new-task-flow-state";
import { handedShares } from "./handed-shares";
import { incomingShareImports, useIncomingShare } from "./IncomingShareProvider";

export function useDraftShareImport(
  route: {
    readonly key: string;
    readonly params?: { readonly draft?: { readonly incomingShareId?: string | string[]; readonly projectId?: string | string[] } };
  },
  session: {
    readonly isDraft: boolean;
    readonly hostId: string;
    readonly id: string;
    readonly draftKey?: string;
  },
) {
  const [openingScope] = useState(solus.sessionCache.scope);
  const scope = useSyncExternalStore(solus.account.changes.subscribe, solus.sessionCache.scope);
  const flowKey = session.isDraft && scope === openingScope ? newTaskFlowKey(route) : undefined;
  const handedShareId = useListened(handedShares.changes, () => handedShares.shareOf(flowKey));
  const { getShare } = useIncomingShare();
  const routeValue = route.params?.draft?.incomingShareId;
  const routeShareId = Array.isArray(routeValue) ? routeValue[0] : routeValue;
  const share = (routeShareId && getShare(routeShareId)) || (handedShareId && getShare(handedShareId));
  const shareId = share ? share.id : undefined;
  const { hostId, id } = session;
  const draftKey = session.draftKey ?? `draft:${scopedThreadKey(hostId, id)}`;
  const routeProject = route.params?.draft?.projectId;
  const projectId = Array.isArray(routeProject) ? routeProject[0] : routeProject;
  const routeKey = route.key;
  useLayoutEffect(() => {
    if (!flowKey || !shareId || !projectId) return;
    incomingShareImports.start({
      flowKey,
      routeKey,
      accountScope: scope,
      draftKey,
      destination: { environmentId: hostId, projectId },
      shareId,
    });
  }, [flowKey, routeKey, scope, draftKey, hostId, projectId, shareId]);
  const importingShare = useListened(incomingShareImports.changes, () =>
    flowKey ? incomingShareImports.isRunning(flowKey) : false,
  );
  return { flowKey, importingShare };
}
