import { useAtomValue } from "@effect/atom-react";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { continuationFailureReason } from "@solus/client-core/session-sync-card";
import type { SessionContinuation } from "@solus/contracts/session-continuation";
import { AGENT_LABELS } from "@solus/contracts/types";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { solus } from "../../solus/runtime";
import { sessionDetailAtom } from "../../solus/session-detail";
import { useSessionContinuation } from "../../solus/session-continuation";
import { cn } from "../../lib/cn";

export function ContinueOnHostNotice({ threadRef }: { readonly threadRef: ScopedThreadRef | null }) {
  return threadRef ? <ThreadContinuation threadRef={threadRef} /> : null;
}

function ThreadContinuation({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { environmentId, threadId } = threadRef;
  const store = useAtomValue(sessionDetailAtom(environmentId, threadId));
  const continuation = useSessionContinuation(environmentId, threadId);
  const navigation = useNavigation();
  const focused = useIsFocused();
  const follow = useEffectEvent(() => {
    if (!store || !focused) return;
    const moved = solus.followContinuation(store);
    if (moved) navigation.dispatch(StackActions.replace("Thread", { environmentId: moved.controller.hostId, threadId }));
  });
  const continuedAt = continuation?.state === "continued" ? continuation.at : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a continuation the host reports takes the screen to the session on its target host
  useEffect(() => {
    if (continuedAt !== null) follow();
  }, [continuedAt, focused]);
  if (!store || !continuation) return null;
  const targetHostId =
    continuation.state === "continued" ? solus.hostIdForInstallation(continuation.targetHostId) : null;
  const open = targetHostId
    ? () => {
        solus.followContinuation(store);
        navigation.dispatch(StackActions.replace("Thread", { environmentId: targetHostId, threadId }));
      }
    : null;
  return <ContinuationNotice threadRef={threadRef} continuation={continuation} store={store} onOpen={open} />;
}

function ContinuationNotice(props: {
  readonly threadRef: ScopedThreadRef;
  readonly continuation: SessionContinuation;
  readonly store: NonNullable<ReturnType<typeof solus.openConversation>>;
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
          sourceHost: solus.registry.host(controller.hostId)?.label ?? gt("This host"),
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
            onPress={() => navigation.navigate("NewTaskEnvironment", { continueOn: props.threadRef })}
          />
          {dismiss}
        </View>
      ) : null}
    </View>
  );
}
