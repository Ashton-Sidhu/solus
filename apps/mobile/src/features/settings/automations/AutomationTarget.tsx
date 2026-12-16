import type { PromptDelivery } from "@solus/contracts/types";
import { useListened } from "@solus-mobile/app/app-context";
import { useMemo } from "react";
import { AppText } from "../../../components/ui/AppText";
import { solus } from "../../../runtime";
import { SelectRow } from "../components/ScheduledTaskFields";

export function AutomationTarget({
  hostId, organizationId, targetSessionId, delivery, disabled, onChange,
}: {
  hostId: string;
  organizationId?: string;
  targetSessionId: string;
  delivery: PromptDelivery;
  disabled: boolean;
  onChange: (id: string, delivery: PromptDelivery) => void;
}) {
  const sessions = useListened(solus.sessionList.changes, solus.sessionList.rows);
  const choices = useMemo(() => sessions
    .filter((row) => row.hostId === hostId && !row.isCloudOnly && !row.placement.archivedAt
      && (!row.record.role || row.record.role === "owner")
      && (!organizationId || row.record.organizationId === organizationId))
    .sort((a, b) => b.record.lastActivityAt - a.record.lastActivityAt)
    .map((row) => ({ id: row.sessionId, title: row.title || row.sessionId })),
  [sessions, hostId, organizationId]);
  const current = choices.find((item) => item.id === targetSessionId);
  return (
    <>
      <SelectRow
        label="Target session"
        borderTop={!targetSessionId}
        value={targetSessionId ? current?.title ?? targetSessionId : "New session per run"}
        actions={disabled ? [] : [{ id: "new", title: "New session per run" }, ...choices]}
        onSelect={(id) => id === "new" ? onChange("", "queue") : onChange(id, delivery)}
      />
      {!!targetSessionId && (
        <>
          <SelectRow
            label="Delivery"
            borderTop
            value={delivery === "steer" ? "Steer or start" : "Queue"}
            actions={disabled ? [] : [{ id: "queue", title: "Queue" }, { id: "steer", title: "Steer or start" }]}
            onSelect={(id) => onChange(targetSessionId, id === "steer" ? "steer" : "queue")}
          />
          <AppText className="px-4 pb-3 text-sm text-foreground-muted">
            {delivery === "steer" ? "Steer the active turn when safe. Otherwise, queue the prompt." : "Wait for the current turn to finish."}
            {" "}Start a turn when idle. Use the session’s model, folder and permissions.
          </AppText>
        </>
      )}
    </>
  );
}
