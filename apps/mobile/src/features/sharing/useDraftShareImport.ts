import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useState, useSyncExternalStore } from "react";
import { solus } from "../../solus/runtime";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { newTaskFlowKey } from "../threads/new-task-flow-state";
import {
  handedShareIdAtom,
  incomingShareImports,
  noHandedShareIdAtom,
  useIncomingShare,
} from "./IncomingShareProvider";

const idleImportFlag = Atom.make(false);
const idleImportPhase = Atom.make(null);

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
  const handedShareId = useAtomValue(flowKey ? handedShareIdAtom(flowKey) : noHandedShareIdAtom);
  const { getShare } = useIncomingShare();
  const routeValue = route.params?.draft?.incomingShareId;
  const routeShareId = Array.isArray(routeValue) ? routeValue[0] : routeValue;
  const share = (routeShareId && getShare(routeShareId)) || (handedShareId && getShare(handedShareId));
  const { hostId, id, draftKey } = session;
  const routeProject = route.params?.draft?.projectId;
  const projectId = Array.isArray(routeProject) ? routeProject[0] : routeProject;
  useAtomValue(flowKey && share && projectId
    ? incomingShareImports.phaseAtom({
        flowKey,
        routeKey: route.key,
        accountScope: scope,
        draftKey: draftKey ?? `draft:${scopedThreadKey(EnvironmentId.make(hostId), ThreadId.make(id))}`,
        destination: { environmentId: hostId, projectId },
        shareId: share.id,
      })
    : idleImportPhase);
  const importingShare = useAtomValue(flowKey ? incomingShareImports.inFlightAtom(flowKey) : idleImportFlag);
  return { flowKey, importingShare };
}
