import { useListened } from "@solus-mobile/app/app-context";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { resourceAllows } from "@solus/contracts/permissions";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { solus } from "../../runtime";

async function stopAgentSession(hostId: string, sessionId: string): Promise<void> {
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("The connection changed.");
  const generation = connection.state.sessionGeneration;
  const record =
    solus.threads.thread(hostId, sessionId)?.record ??
    (await connection.api.sessionRecordGet(sessionId));
  if (
    solus.connections.connection(hostId) !== connection ||
    connection.state.sessionGeneration !== generation
  )
    throw new Error("The connection changed.");
  if (!record || !resourceAllows(record, "drive.prompt"))
    throw new Error("You cannot stop this session.");
  if (!(await connection.api.stopSession(sessionId)))
    throw new Error("The agent is no longer running.");
}

export function SubagentStopButton(props: {
  readonly hostId: string;
  readonly sessionId: string;
  readonly label: string;
  readonly className?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { hostId, sessionId, label } = props;
  const canStop = useListened(
    solus.connections.changes,
    () =>
      solus.connections.readiness(hostId).readiness === "ready" &&
      solus.connections.may(hostId, "host.use"),
  );
  const [stopping, setStopping] = useState(false);
  const lock = useRef(false);
  if (!canStop) return null;

  const stop = async () => {
    if (lock.current) return;
    lock.current = true;
    setStopping(true);
    const result = await settle(() => stopAgentSession(hostId, sessionId));
    lock.current = false;
    setStopping(false);
    if (!result.ok)
      Dialog.alert(
        gt("Could not stop agent"),
        errorDisplayMessage(result.error, m) ?? String(result.error),
      );
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        stopping ? gt("Stopping agent {label}", { label }) : gt("Stop agent {label}", { label })
      }
      accessibilityState={{ busy: stopping, disabled: stopping }}
      disabled={stopping}
      className={cn(
        "size-11 shrink-0 items-center justify-center active:opacity-70",
        props.className,
      )}
      onPress={() =>
        Dialog.confirm({
          title: gt("Stop agent?"),
          message: gt("Stop {label}?", { label }),
          confirmText: gt("Stop", { $context: "verb, confirm button" }),
          destructive: true,
          onConfirm: () => void stop(),
        })
      }
    >
      <View
        className={cn(
          "size-7 items-center justify-center rounded-full",
          stopping ? "bg-subtle-strong" : "bg-danger",
        )}
      >
        <SymbolView
          name="stop.fill"
          size={12}
          tintColorClassName={stopping ? "accent-icon-subtle" : "accent-danger-foreground"}
        />
      </View>
    </Pressable>
  );
}
