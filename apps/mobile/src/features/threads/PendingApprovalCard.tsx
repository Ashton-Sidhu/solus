import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { PendingPermission } from "@solus-mobile/features/conversation/lib/pending-requests";
import { remindLabel, waitingForLabel } from "@solus-mobile/features/conversation/lib/turn-author";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { isHostAvailable } from "@solus/client-core/host-readiness";
import { requestExpiryText } from "@solus/contracts/types";
import type { User } from "@solus/contracts/user";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { m } from "../../i18n/messages";
import { solus } from "../../runtime";
import { permissionOptionTone } from "./session-requests";

export function useIsHostOnline(hostId: string): boolean {
  return useListened(solus.connections.changes, () =>
    isHostAvailable(solus.connections.readiness(hostId)),
  );
}

export function PendingApprovalCard({
  store,
  permission,
}: {
  store: ConversationStore;
  permission: PendingPermission;
}) {
  const gt = useGT();
  const { controller } = store;
  const answers = controller.requestAnswers;
  const answer = useListened(answers.changes, () => answers.state(permission.questionId));
  const mayApprove = useListened(store.meta, () => controller.mayApprove);
  const isHostOnline = useIsHostOnline(controller.hostId);
  const canRespond = !permission.expired;
  const waitsOn = canRespond ? controller.requestWaitsOn(permission) : null;
  const disabled = !canRespond || !mayApprove || !isHostOnline || answer?.phase === "answering";
  return (
    <View className="gap-2.5 rounded-[20px] border border-border bg-card-alt p-4">
      <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
        <T>Approval needed</T>
      </Text>
      <Text className="font-t3-bold text-lg text-foreground">{permission.toolName}</Text>
      {permission.description ? (
        <Text className="font-sans text-sm leading-normal text-foreground-secondary">
          {permission.description}
        </Text>
      ) : null}
      {permission.expired ? (
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          {requestExpiryText(permission.expired)}
        </Text>
      ) : null}
      {waitsOn ? (
        <WaitingForAuthor store={store} questionId={permission.questionId} author={waitsOn} />
      ) : (
        <View className="gap-2">
          {permission.options.map((option) => (
            <Button
              key={option.id}
              label={option.label}
              tone={permissionOptionTone(permission, option.id)}
              disabled={disabled}
              onPress={() => void controller.respondToPermission(permission.questionId, option.id)}
              fullWidth
            />
          ))}
        </View>
      )}
      {answer?.phase === "failed" ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="font-sans text-xs text-danger-foreground"
        >
          {errorDisplayMessage(answer.error, m) ??
            gt("Could not send the answer. Check the host connection and try again.")}
        </Text>
      ) : null}
      {canRespond && !waitsOn && !isHostOnline ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>The host is offline. Reconnect to answer.</T>
        </Text>
      ) : null}
      {!mayApprove && !waitsOn ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>This connection cannot respond to approvals.</T>
        </Text>
      ) : null}
    </View>
  );
}

export function WaitingForAuthor({
  store,
  questionId,
  author,
}: {
  store: ConversationStore;
  questionId: string;
  author: User;
}) {
  const mayRemind = useListened(store.meta, () => store.controller.mayDrive);
  const [phase, setPhase] = useState<"idle" | "sending" | "reminded">("idle");
  const [error, setError] = useState<string | null>(null);
  const remind = async () => {
    setPhase("sending");
    setError(null);
    await store.controller.remindRequest(questionId).then(
      (reminded) => {
        setPhase(reminded ? "reminded" : "idle");
        if (!reminded) setError("This request is no longer open.");
      },
      (cause: unknown) => {
        setPhase("idle");
        setError(cause instanceof Error ? cause.message : "Could not send the reminder.");
      },
    );
  };
  return (
    <View className="gap-2">
      <Text className="font-sans text-sm text-foreground-secondary">{waitingForLabel(author)}</Text>
      {mayRemind ? (
        <Button
          label={phase === "reminded" ? "Reminded" : remindLabel(author)}
          tone="secondary"
          loading={phase === "sending"}
          disabled={phase !== "idle"}
          onPress={() => void remind()}
          fullWidth
        />
      ) : null}
      {error ? <Text className="font-sans text-xs text-danger-foreground">{error}</Text> : null}
    </View>
  );
}
