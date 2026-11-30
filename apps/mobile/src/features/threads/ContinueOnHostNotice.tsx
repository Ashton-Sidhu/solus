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
import { MobileCallout } from "../../solus/UsageSettingsViews";

/**
 * The session's continuation on another host, above the composer (port of T3
 * `ThreadHandoffCard`, #44775), as a prose callout with one line: pending until
 * this turn ends (Keep here), under way, or failed (Try again, Dismiss). A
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
  /** Null when this phone does not reach the target host: then there is no Open. */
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

  // One line, the same words as desktop and web (`continuationNotice`).
  const kind = continuation.state === "failed" ? "caution" : continuation.state === "continued" ? "note" : "info";
  const failureReason =
    continuation.state === "failed"
      ? continuationFailureReason(continuation.reason, {
          sourceHost: solus.registry.host(controller.hostId)?.label ?? gt("This host"),
          provider: AGENT_LABELS[controller.run.provider],
        })
      : null;
  const text =
    continuation.state === "pending"
      ? gt("Continues on {host} after this turn.", { host })
      : continuation.state === "continuing"
        ? gt("Continuing on {host}…", { host })
        : continuation.state === "continued"
          ? gt("This session continues on {host}.", { host })
          : failureReason
            ? `${gt("Could not continue on {host}.", { host })} ${failureReason}`
            : gt("Could not continue on {host}.", { host });
  const dismiss = (
    <Button
      label={gt("Dismiss")}
      size="compact"
      tone="text"
      loading={busy}
      onPress={() => void run(() => controller.dismissContinuation(), gt("Could not dismiss"))}
    />
  );
  const actions =
    continuation.state === "pending" ? (
      mayDrive ? (
        <Button
          label={gt("Keep here")}
          size="compact"
          loading={busy}
          onPress={() => void run(() => controller.keepHere(), gt("Could not keep it here"))}
        />
      ) : null
    ) : continuation.state === "continued" ? (
      <>
        {props.onOpen ? (
          <Button label={gt("Open on {host}", { host })} size="compact" onPress={() => props.onOpen?.()} />
        ) : null}
        {mayDrive ? dismiss : null}
      </>
    ) : continuation.state === "failed" && mayDrive ? (
      <>
        <Button label={gt("Try again")} size="compact" onPress={() => navigation.navigate("NewTaskEnvironment", { continueOn: props.threadRef })} />
        {dismiss}
      </>
    ) : null;

  return (
    <View className="mx-3 mb-2">
      <MobileCallout kind={kind} actions={actions ?? undefined}>
        <Text className="text-sm text-foreground">{text}</Text>
      </MobileCallout>
    </View>
  );
}
