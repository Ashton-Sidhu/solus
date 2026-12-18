import { useApp, useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { resourceAllows } from "@solus/contracts/permissions";
import { useLayoutEffect } from "react";
import type { FeedRowScope } from "./feed-row-scope";
import { useOptionalConversationMeta } from "./work-meta";

const EMPTY: never[] = [];

export function useTurnResources({ store, hostId, sessionId, feed }: FeedRowScope) {
  const app = useApp();
  const host = useOptionalConversationMeta(store, meta => meta.showsHostConversation, false);
  const model = store?.controller.model;
  const cloud = model && app.cloudHistory.isCopy(model) ? model : null;
  const showDiff = useListened(app.personal.changes, () => app.personal.current().showDiffSummaryAfterTurn);
  const earlier = useListened(app.personal.changes, () => app.personal.current().keepDiffSummaryOnEarlierTurns);
  const { artifacts, snapshots } = app.conversationResources;
  const role = useListened(app.threads.changes, () => app.threads.thread(hostId, sessionId)?.record.role);
  const links = useHostQuery(artifacts, host && !cloud && resourceAllows({ role }, "read.transcript")
    ? artifacts.key(hostId, sessionId) : null);
  const changes = useHostQuery(snapshots, host && showDiff && !cloud && resourceAllows({ role }, "read.diffs")
    ? snapshots.key(hostId, sessionId) : null);
  useLayoutEffect(() => {
    feed.setResources({
      artifacts: links.data ?? EMPTY,
      snapshots: changes.data ?? EMPTY,
      latestOnly: !earlier,
      cloudTurn: showDiff && cloud ? promptId => app.cloudHistory.turnOf(cloud, promptId) : undefined,
    });
  }, [app, feed, cloud, links.data, changes.data, earlier, showDiff]);
}
