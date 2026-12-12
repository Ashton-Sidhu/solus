import { hasMergeConflicts } from "@solus-mobile/features/prs/lib/pull-request-permissions";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { queueAction } from "@solus/contracts/pull-request-merge";
import type { PrMergeMethod } from "@solus/contracts/providers";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import * as Dialog from "../../components/ui/Dialog";
import { AppText as Text } from "../../components/ui/AppText";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { SplitButton } from "../../components/ui/SplitButton";
import { solus } from "../../runtime";
import {
  MERGE_METHODS,
  mergeMethodKind,
  mergeUnavailableReason,
  PR_ACTION_ICONS,
  pullRequestActionLabel,
} from "./pullRequestActions";
import { PullRequestGlyph } from "./pullRequestGlyphs";
import { pullRequestStackMerge } from "./pullRequestStack";
import { checkKind } from "./pullRequestStatus";
import type { PullRequestScreen } from "./usePullRequestAction";

type MergeAction = "merge" | "enable-auto-merge" | "disable-auto-merge";

export function PullRequestMergeControls({ screen }: { readonly screen: PullRequestScreen }) {
  const { detail, permissions, target, action: stateAction } = screen;
  const pr = detail.overview.pullRequest;
  const gt = useGT();
  const m = useMessages();
  const [selectedMethod, setSelectedMethod] = useState<PrMergeMethod | null>(null);
  const running = stateAction.running;
  const busy = running === "merge" || running === "auto-merge";
  const stateBusy = running === "lifecycle";
  const methods = permissions.mergeMethods;
  const method =
    selectedMethod !== null && methods.includes(selectedMethod)
      ? selectedMethod
      : permissions.defaultMergeMethod;
  const stack = detail.stack;
  const stackActions = permissions.canMergeStack;
  const stackFresh = !(detail.reading?.includes("stack") ?? false);
  const stackFailed = detail.missing.includes("stack");
  const scope = stack ? pullRequestStackMerge(stack, pr.number, m) : null;
  const canMergeSingle = !stackActions || (!stack && stackFresh && !stackFailed);
  const checkingStack = permissions.connected && stackActions && !stackFresh;
  const reason =
    (!permissions.connected
      ? permissions.readOnly
        ? gt("This connection is read-only.")
        : gt("Reconnect to merge.")
      : mergeUnavailableReason(pr, true, m)) ??
    (stack
      ? !stackActions
        ? gt("This host can show stacks but cannot merge them.")
        : !stackFresh
          ? gt("Refresh the stack before merging.")
          : scope?.reason
      : !canMergeSingle
        ? stackFailed
          ? gt("Couldn't check stack membership. Refresh before merging.")
          : gt("Checking stack membership…")
        : null);
  const canMerge = !busy && method !== null && !reason && !(scope && pr.autoMergeEnabled);
  const label = method
    ? scope && scope.layers.length > 1
      ? gt(
          "{kind, select, squash {Squash and merge stack ({count})} merge {Create a merge commit stack ({count})} rebase {Rebase and merge stack ({count})} other {Fast-forward merge stack ({count})}}",
          { kind: mergeMethodKind(method), count: scope.layers.length },
        )
      : m(MERGE_METHODS[method].title)
    : gt("Merge unavailable");
  const nextAction =
    pr.state === "closed" ? "reopen" : pr.state === "open" && pr.draft ? "ready" : null;
  const status: {
    label: string;
    icon: AppSymbolName;
    final?: boolean;
    action?: "ready" | "reopen";
  } | null =
    nextAction && stateAction.available(nextAction)
      ? {
          label: pullRequestActionLabel(nextAction, m),
          icon: PR_ACTION_ICONS[nextAction],
          final: nextAction === "reopen",
          action: nextAction,
        }
      : pr.state === "merged"
        ? {
            label: gt("Merged", { $context: "pull request state" }),
            icon: PullRequestGlyph.merged,
            final: true,
          }
        : pr.state === "closed"
          ? {
              label: gt("Closed", { $context: "pull request state" }),
              icon: PullRequestGlyph.closed,
              final: true,
            }
          : pr.draft
            ? {
                label: gt("Draft", { $context: "pull request state" }),
                icon: PullRequestGlyph.draft,
              }
            : hasMergeConflicts(pr)
              ? { label: gt("Resolve conflicts to merge"), icon: PullRequestGlyph.conflicting }
              : pr.autoMergeEnabled
                ? {
                    label: pr.autoMergeMethod
                      ? gt(
                          "Auto-merge pending ({kind, select, squash {squash} merge {merge} rebase {rebase} fastForward {fast-forward} other {{method}}})",
                          {
                            kind: mergeMethodKind(pr.autoMergeMethod),
                            method: pr.autoMergeMethod,
                          },
                        )
                      : gt("Auto-merge pending"),
                    icon: "clock",
                  }
                : checkingStack && !busy
                  ? { label: gt("Checking stack…"), icon: PullRequestGlyph.merged }
                  : null;
  const autoAction = pr.autoMergeEnabled ? "disable-auto-merge" : "enable-auto-merge";
  const stackAutoMerge =
    stack !== null && stackActions && stackFresh && permissions.canEnableStackAutoMerge;
  const stackDisable = stack !== null && permissions.canDisableStackAutoMerge;
  const canAutoMerge =
    !busy &&
    (autoAction === "disable-auto-merge"
      ? stackDisable || permissions.canDisableAutoMerge
      : stack
        ? stackAutoMerge && scope !== null && !scope.reason
        : canMergeSingle && permissions.canEnableAutoMerge);
  const requiredPending =
    detail.checks?.required.some((check) => checkKind(check) === "pending") ?? false;
  const primaryAutoMerge =
    stackAutoMerge &&
    !!scope &&
    canAutoMerge &&
    autoAction === "enable-auto-merge" &&
    !status &&
    requiredPending;

  const run = async (
    action: MergeAction,
    chosen: PrMergeMethod,
    shownHeadSha: string,
  ): Promise<unknown> => {
    const actions = solus.pullRequestActions;
    if (action === "disable-auto-merge")
      return stack && stackDisable
        ? actions.disableStackAutoMerge(target, stack.number)
        : actions.disableAutoMerge(target);
    const stackInput =
      stack && scope
        ? { stackNumber: stack.number, method: chosen, expectedHeads: scope.heads }
        : null;
    if (action === "enable-auto-merge")
      return stackAutoMerge && stackInput
        ? actions.enableStackAutoMerge(target, stackInput)
        : actions.enableAutoMerge(target, chosen, shownHeadSha);
    return stackInput
      ? actions.mergeStack(target, stackInput)
      : actions.merge(target, chosen, shownHeadSha);
  };
  const perform = async (action: MergeAction, shownHeadSha: string) => {
    if (
      solus.pullRequestActions.runningOf(target) !== null ||
      (action !== "disable-auto-merge" && !method) ||
      (action === "merge" ? !canMerge : !canAutoMerge)
    )
      return;
    const result = await settle(() => run(action, method ?? "merge", shownHeadSha));
    if (!result.ok)
      Dialog.alert(
        gt("Couldn't complete the merge action"),
        errorDisplayMessage(result.error, m) ?? gt("Try again."),
      );
  };
  const confirm = (action: MergeAction) => {
    const shownHeadSha = pr.headSha;
    const title =
      action === "merge"
        ? scope && scope.layers.length > 1
          ? gt(
              "{count, plural, one {Merge {count} stack layers?} other {Merge {count} stack layers?}}",
              { count: scope.layers.length },
            )
          : gt("Merge pull request?")
        : action === "enable-auto-merge"
          ? scope
            ? gt("Auto-merge stack?")
            : gt("Enable auto-merge?")
          : scope
            ? gt("Cancel stack auto-merge?")
            : gt("Disable auto-merge?");
    const message =
      action === "merge" && scope
        ? gt(
            "Merge {layers} into {base} using {kind, select, squash {squash} merge {merge} rebase {rebase} fastForward {fast-forward} other {{method}}}. Layers above #{number} stay open.",
            {
              layers: scope.layers.map((layer) => `#${layer.number}`).join(" → "),
              base: stack?.base ?? "",
              kind: mergeMethodKind(method),
              method: method ?? "",
              number: pr.number,
            },
          )
        : action === "enable-auto-merge" && stackAutoMerge && scope
          ? gt(
              "Merge {layers} into {base} using {kind, select, squash {squash} merge {merge} rebase {rebase} fastForward {fast-forward} other {{method}}} once their requirements are met. This may happen immediately.",
              {
                layers: scope.layers.map((layer) => `#${layer.number}`).join(" → "),
                base: stack?.base ?? "",
                kind: mergeMethodKind(method),
                method: method ?? "",
              },
            )
          : action === "enable-auto-merge"
            ? gt(
                "Merge #{number} using {kind, select, squash {squash} merge {merge} rebase {rebase} fastForward {fast-forward} other {{method}}} when its requirements are met. This may happen immediately.",
                { number: pr.number, kind: mergeMethodKind(method), method: method ?? "" },
              )
            : action === "disable-auto-merge"
              ? gt("Stop GitHub from automatically merging this pull request.")
              : gt(
                  "Merge #{number} into {branch} using {kind, select, squash {squash} merge {merge} rebase {rebase} fastForward {fast-forward} other {{method}}}.",
                  {
                    number: pr.number,
                    branch: pr.baseRef,
                    kind: mergeMethodKind(method),
                    method: method ?? "",
                  },
                );
    Dialog.alert(title, message, [
      { text: gt("Cancel"), style: "cancel" },
      {
        text:
          action === "merge"
            ? label
            : action === "enable-auto-merge"
              ? gt("Enable auto-merge")
              : gt("Disable auto-merge"),
        onPress: () => void perform(action, shownHeadSha),
      },
    ]);
  };
  const entry = pr.mergeQueue?.entry;
  if (pr.state === "open" && (entry || (pr.mergeQueue?.required && !pr.draft && !stack))) {
    return (
      <PullRequestQueueControls
        screen={screen}
        canMergeSingle={canMergeSingle}
        reason={reason}
        retryStack={stackFailed && stackActions}
        onAutoMerge={canAutoMerge ? () => confirm(autoAction) : undefined}
      />
    );
  }
  return (
    <View className="gap-2 border-t border-border-subtle p-3">
      <SplitButton
        label={
          busy || stateBusy
            ? gt("Working…")
            : !permissions.connected
              ? permissions.readOnly
                ? gt("Read-only connection")
                : gt("Reconnect to merge")
              : (status?.label ?? (primaryAutoMerge ? gt("Auto-merge stack") : label))
        }
        accessibilityLabel={
          status
            ? status.label
            : scope
              ? gt(
                  "{count, plural, one {{label}, {count} stack layers through '#'{number}} other {{label}, {count} stack layers through '#'{number}}}",
                  {
                    label,
                    count: scope.layers.length,
                    number: pr.number,
                  },
                )
              : label
        }
        icon={status?.icon ?? PullRequestGlyph.merged}
        disabled={
          status?.action ? stateBusy : (!canMerge && !primaryAutoMerge) || status !== null
        }
        loading={busy || stateBusy || (!status?.action && checkingStack)}
        onPress={() =>
          status?.action
            ? void stateAction.perform(status.action)
            : confirm(primaryAutoMerge ? "enable-auto-merge" : "merge")
        }
        menuTitle={gt("Merge options")}
        actions={
          status?.final
            ? []
            : [
                ...methods.map((id) => ({
                  id,
                  title: m(MERGE_METHODS[id].title),
                  state: id === method ? ("on" as const) : ("off" as const),
                  attributes: { disabled: !canMerge && !canAutoMerge },
                })),
                ...(primaryAutoMerge && canMerge ? [{ id: "merge-stack", title: label }] : []),
                ...(canAutoMerge && !primaryAutoMerge
                  ? [
                      {
                        id: autoAction,
                        title: pr.autoMergeEnabled
                          ? scope
                            ? gt("Cancel stack auto-merge")
                            : gt("Disable auto-merge")
                          : scope
                            ? gt("Auto-merge stack")
                            : gt("Enable auto-merge"),
                        image: "clock",
                      },
                    ]
                  : []),
              ]
        }
        onPressAction={(id) => {
          const selected = methods.find((candidate) => candidate === id);
          if (selected) setSelectedMethod(selected);
          else if (id === "merge-stack" && canMerge) confirm("merge");
          else if (id === autoAction && canAutoMerge) confirm(autoAction);
        }}
      />
      {permissions.connected && !status && reason ? (
        <Text className="px-1 text-xs text-foreground-muted">{reason}</Text>
      ) : null}
      {stackFailed && stackActions ? (
        <Button
          label={gt("Retry stack lookup")}
          tone="text"
          onPress={() =>
            void solus.pullRequests.details.refresh(solus.pullRequests.detailKey(target))
          }
        />
      ) : null}
    </View>
  );
}

function PullRequestQueueControls({
  screen, canMergeSingle, reason, retryStack, onAutoMerge,
}: {
  screen: PullRequestScreen;
  canMergeSingle: boolean;
  reason: string | null | undefined;
  retryStack: boolean;
  onAutoMerge?: () => void;
}) {
  const { target, permissions, action: { running } } = screen;
  const pr = screen.detail.overview.pullRequest;
  const entry = pr.mergeQueue?.entry;
  const gt = useGT();
  const m = useMessages();
  const busy = running === "merge" || running === "auto-merge";
  const change = permissions.connected ? queueAction(pr) : null;
  const enqueue = change === "enqueue" && canMergeSingle;
  const label = entry ? gt("Remove from queue") : gt("Add to merge queue");
  const updateQueue = async () => {
    if (!change || solus.pullRequestActions.runningOf(target)) return;
    const result = await settle(() => solus.pullRequestActions.setMergeQueue(target, change, pr.headSha));
    if (!result.ok) Dialog.alert(gt("Couldn't change the merge queue"), errorDisplayMessage(result.error, m) ?? gt("Try again."));
  };
  return (
    <View className="gap-2 border-t border-border-subtle p-3">
      {entry ? (
        <Text className="px-1 text-sm font-t3-medium">
          {entry.position === null ? gt("In merge queue") : gt("Queued (#{position})", { position: entry.position })}
        </Text>
      ) : null}
      {enqueue || change === "dequeue" ? (
        <Button
          label={label}
          tone={enqueue ? "primary" : "secondary"}
          fullWidth
          loading={busy}
          disabled={running !== null}
          onPress={() => Dialog.alert(
            enqueue ? gt("Add to merge queue?") : gt("Remove from queue?"),
            gt("Pull request #{number} at {sha}", { number: pr.number, sha: pr.headSha.slice(0, 7) }),
            [{ text: gt("Cancel"), style: "cancel" }, { text: label, onPress: () => void updateQueue() }],
          )}
        />
      ) : !entry ? (
        <Text className="px-1 text-xs text-foreground-muted">
          {pr.autoMergeEnabled ? gt("Auto-merge pending") : reason ?? gt("Waiting for merge requirements")}
        </Text>
      ) : null}
      {!entry && onAutoMerge && !enqueue ? (
        <Button
          label={pr.autoMergeEnabled ? gt("Disable auto-merge") : gt("Enable auto-merge")}
          fullWidth
          onPress={onAutoMerge}
        />
      ) : null}
      {!entry && retryStack ? (
        <Button label={gt("Retry stack lookup")} tone="text" onPress={() => void solus.pullRequests.details.refresh(solus.pullRequests.detailKey(target))} />
      ) : null}
    </View>
  );
}
