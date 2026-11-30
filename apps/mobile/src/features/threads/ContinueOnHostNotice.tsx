import { useAtomValue } from "@effect/atom-react";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { sessionSyncFailureText } from "@solus/client-core/session-sync-card";
import type { SessionContinuation, SessionContinuationStep } from "@solus/contracts/session-continuation";
import { AGENT_LABELS } from "@solus/contracts/types";
import { isSessionSyncFailure } from "@solus-mobile/features/conversation/lib/session-continuation";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { solus } from "../../solus/runtime";
import { sessionDetailAtom } from "../../solus/session-detail";
import { useSessionContinuation } from "../../solus/session-continuation";

/**
 * The session's continuation on another host, above the composer (port of T3
 * `ThreadHandoffCard`, #44775): pending until this turn ends (with Keep it
 * here), under way (with its step), or failed (with Try again and Dismiss). A
 * finished one takes the screen to the conversation on the target host.
 */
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
    // Another screen the person opened on top is theirs to keep; coming back follows then.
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
  // Open on the target: the first time it moves the conversation; after that it opens the one there.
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
  /** Null when this phone does not know the target host. */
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

  const title =
    continuation.state === "pending"
      ? gt("Continuing on {host} when this turn ends", { host })
      : continuation.state === "continuing"
        ? gt("Continuing on {host}…", { host })
        : continuation.state === "continued"
          ? gt("This session continues on {host}", { host })
          : gt("Could not continue on {host}", { host });
  const detail =
    continuation.state === "pending"
      ? gt("Sending a message keeps it here instead.")
      : continuation.state === "continuing"
        ? stepText(continuation.step, host, gt)
        : continuation.state === "failed"
          ? isSessionSyncFailure(continuation.reason)
            ? sessionSyncFailureText(continuation.reason, {
                sourceHost: gt("this host"),
                runHost: host,
                provider: AGENT_LABELS[controller.run.provider],
              }).message
            : continuation.reason === "target-unreachable"
              ? gt("This host could not reach {host}.", { host })
              : gt("Background work still runs here. Try again when it ends.")
          : null;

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
      {continuation.state === "pending" ? (
        <Button
          label={gt("Keep it here")}
          size="compact"
          loading={busy}
          disabled={!mayDrive}
          onPress={() => void run(() => controller.keepHere(), gt("Could not keep it here"))}
        />
      ) : continuation.state === "continued" ? (
        <View className="flex-row gap-2">
          <Button
            label={gt("Open on {host}", { host })}
            size="compact"
            icon="arrow.up.right"
            disabled={props.onOpen === null}
            onPress={() => props.onOpen?.()}
          />
          {mayDrive ? (
            <Button
              label={gt("Dismiss")}
              size="compact"
              tone="text"
              onPress={() => void run(() => controller.dismissContinuation(), gt("Could not dismiss"))}
            />
          ) : null}
        </View>
      ) : continuation.state === "failed" ? (
        <View className="flex-row gap-2">
          {mayDrive ? (
            <Button
              label={gt("Try again")}
              size="compact"
              onPress={() =>
navigation.navigate("ContinueOnHost", props.threadRef)
              }
            />
          ) : null}
          {mayDrive ? (
            <Button
              label={gt("Dismiss")}
              size="compact"
              tone="text"
              loading={busy}
              onPress={() => void run(() => controller.dismissContinuation(), gt("Could not dismiss"))}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function stepText(step: SessionContinuationStep, host: string, gt: ReturnType<typeof useGT>): string {
  switch (step) {
    case "checkpoint":
      return gt("Saving the code of this session");
    case "transfer":
      return gt("Sending the session to {host}", { host });
    case "sync":
      return gt("Syncing the session on {host}", { host });
  }
}
