import React, { useMemo } from "react";

import { ActiveNewTaskContext } from "./active-new-task";

export function NewTaskFlowProvider(
  props: React.PropsWithChildren<{
    active: boolean;
    routeDraftId: string | undefined;
  }>,
) {
  const { active, routeDraftId } = props;
  const activeNewTask = useMemo(
    () => (active ? { pendingKey: routeDraftId ? `draft-task:${routeDraftId}` : null } : null),
    [active, routeDraftId],
  );
  return <ActiveNewTaskContext value={activeNewTask}>{props.children}</ActiveNewTaskContext>;
}
