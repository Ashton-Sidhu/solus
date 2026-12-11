import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { continuationFailureReason } from "@solus/client-core/session-sync-card";
import type { SessionContinuation } from "@solus/contracts/session-continuation";
import { AGENT_LABELS } from "@solus/contracts/types";
import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { solus } from "../../runtime";
import { cn } from "../../lib/cn";

const selectContinuation = (meta: ConversationMeta) => meta.continuation;

export function ContinueOnHostNotice({ store }: { readonly store: ConversationStore }) {
  const continuation = useConversationMeta(store, selectContinuation);
  const navigation = useNavigation();
  const focused = useIsFocused();
  const sessionId = store.controller.run.sessionId;
  const follow = useEffectEvent(() => {
    if (!focused) return;
    const moved = solus.followContinuation(store);
    if (moved) navigation.dispatch(StackActions.replace("Thread", { environmentId: moved.controller.hostId, threadId: sessionId }));
  });
  const continuedAt = continuation?.state === "continued" ? continuation.at : null;
  useEffect(() => {
    if (continuedAt !== null) follow();
  }, [continuedAt, focused]);
  if (!continuation) return null;
  const targetHostId =
    continuation.state === "continued" ? solus.knownHostId(continuation.targetHostId) : null;
  const open = targetHostId
    ? () => {
        solus.followContinuation(store);
        navigation.dispatch(StackActions.replace("Thread", { environmentId: targetHostId, threadId: sessionId }));
      }
    : null;
  return <ContinuationNotice continuation={continuation} store={store} onOpen={open} />;
}

function ContinuationNotice(props: {
  readonly continuation: SessionContinuation;
  readonly store: ConversationStore;
  readonly onOpen: (() => void) | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const [busy, setBusy] = useState(false);
  const { continuation, store } = props;
  const { controller } = store;
  const host = continuation.targetLabel;
  const mayDrive = controller.mayDrive;

  const run = async (action: () => Promise<void>, failureTitle: string) => {
    setBusy(true);
    const failure = await action().then(() => null, (error: Error) => error.message || gt("Try again."));
    setBusy(false);
    if (failure !== null) Dialog.alert(failureTitle, failure);
  };

  const failureReason =
    continuation.state === "failed"
      ? continuationFailureReason(continuation.reason, {
          sourceHost: solus.connections.nameOf(controller.hostId) ?? gt("This host"),
          provider: AGENT_LABELS[controller.run.provider],
        })
      : null;
  const title =
    continuation.state === "pending"
      ? gt("Continues on {host} after this turn", { host })
      : continuation.state === "continuing"
        ? gt("Continuing on {host}…", { host })
        : continuation.state === "continued"
          ? gt("This session continues on {host}", { host })
          : gt("Could not continue on {host}", { host });
  const detail =
    continuation.state === "pending"
      ? gt("Sending a message keeps it here instead.")
      : continuation.state === "continued"
        ? gt("Its next turn runs there.")
        : failureReason;
  const dismiss = (
    <Button
      label={gt("Dismiss")}
      size="compact"
      tone="text"
      loading={busy}
      onPress={() => void run(() => controller.dismissContinuation(), gt("Could not dismiss"))}
    />
  );

  return (
    <View className="mx-3 mb-2 gap-2 rounded-xl border border-border-subtle bg-screen p-3">
      <Text
        className={cn(
          "text-sm font-t3-bold",
          continuation.state === "failed" ? "text-danger-foreground" : "text-foreground",
        )}
      >
        {title}
      </Text>
      {detail === null ? null : <Text className="text-sm text-foreground-secondary">{detail}</Text>}
      {continuation.state === "pending" && mayDrive ? (
        <Button
          label={gt("Keep here")}
          size="compact"
          loading={busy}
          onPress={() => void run(() => controller.keepHere(), gt("Could not keep it here"))}
        />
      ) : continuation.state === "continued" && (props.onOpen || mayDrive) ? (
        <View className="flex-row gap-2">
          {props.onOpen ? (
            <Button
              label={gt("Open on {host}", { host })}
              size="compact"
              icon="arrow.up.right"
              onPress={() => props.onOpen?.()}
            />
          ) : null}
          {mayDrive ? dismiss : null}
        </View>
      ) : continuation.state === "failed" && mayDrive ? (
        <View className="flex-row gap-2">
          <Button
            label={gt("Try again")}
            size="compact"
            onPress={() => navigation.navigate("NewTaskEnvironment", {
              continueOn: { environmentId: controller.hostId, threadId: controller.run.sessionId },
            })}
          />
          {dismiss}
        </View>
      ) : null}
    </View>
  );
}
