import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { PendingPermission } from "@solus-mobile/features/conversation/lib/pending-requests";
import { remindLabel, waitingForLabel } from "@solus-mobile/features/conversation/lib/turn-author";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { isHostAvailable } from "@solus/client-core/host-readiness";
import { hostPathBaseName } from "@solus/contracts/host-path";
import { AGENT_LABELS, requestExpiryText } from "@solus/contracts/types";
import type { User } from "@solus/contracts/user";
import { T, Var, useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { solus } from "../../runtime";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { t3DriverFor } from "../usage/UsageSettingsViews";
import { WorkCommandText } from "./rows/work-code-text";
import { permissionOptionTone } from "./session-requests";

export function useIsHostOnline(hostId: string): boolean {
  return useListened(solus.connections.changes, () =>
    isHostAvailable(solus.connections.readiness(hostId)),
  );
}

export function PendingApprovalCard({
  store,
  permission,
  childTitle,
}: {
  store: ConversationStore;
  permission: PendingPermission;
  childTitle?: string;
}) {
  const gt = useGT();
  const { controller } = store;
  const { themeAppearance } = useAppearancePreferences();
  const keyboardVisible = useKeyboardState((state) => state.height > 0);
  const { provider, workingDirectory } = controller.run;
  const agent = AGENT_LABELS[provider];
  const folder = hostPathBaseName(workingDirectory);
  const answers = controller.requestAnswers;
  const answer = useListened(answers.changes, () => answers.state(permission.questionId));
  const mayApprove = useListened(store.meta, () => controller.mayApprove);
  const isHostOnline = useIsHostOnline(controller.hostId);
  const canRespond = !permission.expired;
  const waitsOn = canRespond ? controller.requestWaitsOn(permission) : null;
  const disabled = !canRespond || !mayApprove || !isHostOnline || answer?.phase === "answering";
  return (
    <View className="gap-2.5 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="flex-row items-center gap-2">
        <ProviderIcon provider={t3DriverFor(provider)} size={18} />
        <Text className="flex-1 font-t3-medium text-sm text-foreground-secondary">
          {childTitle ? (
            <T>
              Approval from <Var>{childTitle}</Var>
            </T>
          ) : permission.subagent ? (
            gt("Agent “{name}” asks for permission", { name: permission.subagent })
          ) : (
            gt("{agent} asks for permission", { agent })
          )}
        </Text>
      </View>
      <Text className="font-t3-bold text-lg text-foreground">
        {permission.code ? gt("Run a shell command in {folder}", { folder }) : permission.toolName}
      </Text>
      {permission.description ? (
        <Text className="font-sans text-sm leading-normal text-foreground-secondary">
          {permission.description}
        </Text>
      ) : null}
      {permission.code ? (
        <ScrollView
          nestedScrollEnabled
          className={`${keyboardVisible ? "max-h-16" : "max-h-60"} rounded-xl border border-border bg-card`}
          contentContainerClassName="px-3 py-2.5"
        >
          <WorkCommandText command={permission.code.code} theme={themeAppearance} />
        </ScrollView>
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
          {permission.options.some((option) => option.id === "acceptForProject") ? (
            <Text className="font-sans text-sm leading-5 text-foreground-muted">
              <T>Project approval applies to this Codex instance on this host. Revoke it in Settings → Agent profile.</T>
            </Text>
          ) : null}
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
          {errorDisplayMessage(answer.error) ??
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
