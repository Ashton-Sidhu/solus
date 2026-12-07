import { useMessages } from "gt-react-native";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { getSolusDirectory } from "../../solus/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { getPendingThreadOrder } from "../../state/thread-order";
import { queuedThreadKeysAtom } from "../../state/use-thread-outbox";
import { useHomeListOptions } from "../home/home-list-options";
import { buildHomeProjectScopes, resolveHomeProjectFilterScope } from "../home/homeThreadList";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { buildThreadListV2Items, threadListInboxReturns } from "./threadListV2";
import { useThreadListV2ShelfPreferences } from "./use-thread-list-v2-shelf-preferences";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

export function useReplyDestination() {
  const selectDetail = useSelectWorkspaceDetail();
  const resolve = useMessages();
  const { options, layouts } = useHomeListOptions();
  const { workingShelfEnabled, workingShelfExpanded } = useThreadListV2ShelfPreferences();
  return (source: EnvironmentThreadShell) => {
    const sourceKey = scopedThreadKey(source.environmentId, source.id);
    const readItems = () => {
      const displayed = layouts?.sidebar?.visible ? layouts.sidebar : layouts?.home ?? layouts?.sidebar;
      if (displayed) return displayed.layout.items;
      const { environments, projects, listHosts } = getSolusDirectory();
      const environmentId = environments.some((host) => host.environmentId === options.selectedEnvironmentId)
        ? options.selectedEnvironmentId : null;
      const scopes = buildHomeProjectScopes({ projects, environmentId, projectGroupingMode: options.projectGroupingMode }, resolve);
      const project = resolveHomeProjectFilterScope(scopes, projects, options);
      const threads = appAtomRegistry.get(steadyNavigationThreadShellsAtom).filter((thread) => thread.archivedAt === null);
      const inbox = threadListInboxReturns.observe(workingShelfEnabled ? threads : null);
      return buildThreadListV2Items({
        threads, environmentId, projectRefs: project?.projectRefs ?? null,
        searchQuery: "", now: new Date().toISOString(), selectedThreadKey: sourceKey,
        pendingOrder: getPendingThreadOrder(), queuedThreadKeys: appAtomRegistry.get(queuedThreadKeysAtom),
        workingShelfEnabled, workingShelfExpanded, isWorking: inbox.isWorking, inboxReturnAt: inbox.returnedAt,
        settlementEnvironmentIds: listHosts.settlementEnvironmentIds, snoozeEnvironmentIds: listHosts.snoozeEnvironmentIds,
      }).items;
    };
    const items = readItems();
    const index = items.findIndex(({ thread }) => scopedThreadKey(thread.environmentId, thread.id) === sourceKey);
    const successors = index < 0 ? [] : items.slice(index + 1)
      .filter((item) => item.variant === "card")
      .map(({ thread }) => scopedThreadKey(thread.environmentId, thread.id));
    return () => {
      const eligible = new Map(readItems()
        .filter((item) => item.variant === "card")
        .map(({ thread }) => [scopedThreadKey(thread.environmentId, thread.id), thread]));
      for (const key of successors) {
        const next = eligible.get(key);
        if (next) {
          selectDetail({ name: "Thread", params: { environmentId: next.environmentId, threadId: next.id } });
          return;
        }
      }
      selectDetail({ name: "Thread", params: {
        draft: { requestId: uuidv4(), environmentId: source.environmentId, projectId: source.projectId },
      } });
    };
  };
}
