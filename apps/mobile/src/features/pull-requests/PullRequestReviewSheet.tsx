import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { GITHUB_TERMS } from "@solus-mobile/lib/source-control/github-links";
import type { PrReviewVerdict } from "@solus/contracts/providers";
import {
  StackActions,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { Pressable, View } from "react-native";
import { usePullRequestReviewDraft } from "./usePullRequestReviewDraft";
import { reviewPositionLabel } from "./pullRequestDiffComments";
import {
  AppText as Text,
  AppTextInput as TextInput,
} from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { solus } from "../../runtime";
import { PullRequestSheetContent as SheetContent } from "./PullRequestSheetContent";
import type { PullRequestParams } from "./pullRequestRef";
import { usePullRequestAccess } from "./usePullRequestAccess";
import { usePullRequestDetail } from "./usePullRequestDetail";
import { m as resolveMessage } from "../../i18n/messages";

function useActionSubmission() {
  const navigation = useNavigation();
  const gt = useGT();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    const result = await settle(operation);
    pending.current = false;
    setBusy(false);
    if (result.ok) {
      if (navigation.isFocused()) navigation.goBack();
      return;
    }
    setError(
      errorDisplayMessage(result.error, resolveMessage) ??
        gt("The provider could not complete this action. Try again."),
    );
  };
  return { busy, error, submit };
}

const VERDICTS = [
  { value: "comment", title: msg("Comment", { $context: "review verdict" }) },
  { value: "approve", title: msg("Approve", { $context: "review verdict" }) },
  {
    value: "request-changes",
    title: msg("Request changes"),
  },
] as const;

const term = changeRequestTermKind(GITHUB_TERMS);

export function PullRequestReviewSheet({
  route,
}: StaticScreenProps<
  PullRequestParams & {
    readonly mode: "review" | "comment";
    readonly reviewedHeadSha?: string | undefined;
  }
>) {
  const params = route.params;
  const gt = useGT();
  const m = useMessages();
  const store = usePullRequestReviewDraft(params);
  const { ref } = store;
  const result = usePullRequestDetail(ref);
  const { refresh: refreshDetail } = result;
  useFocusEffect(refreshDetail);
  const pr = result.data?.overview.pullRequest ?? null;
  const { canWrite, permissions } = usePullRequestAccess(ref.hostId, pr);
  const submission = useActionSubmission();
  const navigation = useNavigation();
  const reviewing = params.mode === "review";
  const body = reviewing ? store.draft.summary : store.draft.comment;
  const setBody = (next: string) =>
    reviewing
      ? solus.reviewDrafts.setSummary(ref, next)
      : solus.reviewDrafts.setComment(ref, next);
  const reviewedHeadSha = params.reviewedHeadSha ?? pr?.headSha;
  const stale =
    reviewedHeadSha !== pr?.headSha ||
    store.draft.comments.some((comment) => comment.headSha !== reviewedHeadSha);
  const [requestedVerdict, setRequestedVerdict] =
    useState<PrReviewVerdict>("comment");
  const offered = canWrite
    ? VERDICTS.filter((option) => permissions.verdicts.includes(option.value))
    : [];
  const verdict =
    offered.find((option) => option.value === requestedVerdict) ?? offered[0];
  const canSubmitComments =
    !store.draft.comments.length || permissions.canInlineComment;
  const canSubmit =
    (!reviewing || (Boolean(reviewedHeadSha) && !stale && canSubmitComments)) &&
    (reviewing
      ? verdict !== undefined &&
        (verdict.value === "approve" ||
          body.trim().length > 0 ||
          store.draft.comments.length > 0)
      : canWrite && permissions.canComment && body.trim().length > 0);
  const perform = () =>
    submission.submit(async () => {
      if (!canSubmit)
        throw new Error(
          gt("Add your feedback and check your permissions before submitting."),
        );
      if (reviewing && verdict && reviewedHeadSha) {
        await solus.pullRequestActions.submitReview(ref, {
          verdict: verdict.value,
          body,
          headSha: reviewedHeadSha,
          ...(pr?.baseSha ? { baseSha: pr.baseSha } : {}),
        });
        return;
      }
      await solus.pullRequestActions.comment(ref, body);
      solus.reviewDrafts.clearComment(ref, body);
    });
  return (
    <SheetContent
      title={reviewing ? gt("Submit review") : gt("Add comment")}
      subtitle={`#${params.number} · ${
        reviewing && reviewedHeadSha
          ? gt("reviewing {sha}", { sha: reviewedHeadSha.slice(0, 7) })
          : params.repository
      }`}
      busy={submission.busy}
      footer={
        <Button
          label={
            submission.busy
              ? gt("Submitting…")
              : reviewing
                ? verdict?.value === "approve"
                  ? gt("Approve", { $context: "review verdict" })
                  : verdict?.value === "request-changes"
                    ? gt("Request changes")
                    : gt("Submit review")
                : gt("Post comment")
          }
          fullWidth
          tone="contrast"
          loading={submission.busy}
          disabled={!canSubmit || pr === null || result.error !== null}
          onPress={() => void perform()}
        />
      }
    >
      {reviewing && offered.length > 1 ? (
        <SegmentedControl
          options={offered.map((option) => ({
            value: option.value,
            label: m(option.title),
          }))}
          selected={verdict?.value ?? "comment"}
          onSelect={(value) => {
            if (!submission.busy) setRequestedVerdict(value);
          }}
          size="compact"
        />
      ) : null}
      <Text className="px-4 text-xs text-foreground-muted">
        {reviewing
          ? gt("Summary")
          : gt("Comment", { $context: "noun, field label" })}
      </Text>
      <TextInput
        multiline
        accessibilityLabel={
          reviewing
            ? gt("Review summary")
            : gt("Comment", { $context: "noun, field label" })
        }
        placeholder={
          reviewing ? gt("Summarize your review…") : gt("Write a comment…")
        }
        placeholderTextColorClassName="accent-foreground-muted"
        editable={!submission.busy}
        value={body}
        maxLength={65536}
        onChangeText={setBody}
        className="min-h-36 rounded-[20px] bg-grouped-card p-4 text-base text-foreground"
        style={{ textAlignVertical: "top" }}
      />
      {reviewing && store.draft.comments.length ? (
        <View className="gap-2">
          <Text className="text-sm font-t3-medium">
            {gt(
              "{count, plural, one {{count} pending line comment} other {{count} pending line comments}}",
              { count: store.draft.comments.length },
            )}
          </Text>
          {store.draft.comments.map((draft) => (
            <Pressable
              key={draft.id}
              accessibilityRole="button"
              disabled={submission.busy}
              onPress={() => {
                const outdated = draft.headSha !== pr?.headSha;
                if (outdated)
                  navigation.dispatch(
                    StackActions.replace("PullRequestFile", {
                      ...params,
                      path: draft.path,
                      replacingDraftId: draft.id,
                    }),
                  );
                else
                  navigation.dispatch(
                    StackActions.replace("PullRequestInlineComment", {
                      ...params,
                      ...draft,
                      draftId: draft.id,
                    }),
                  );
              }}
              className="gap-1 rounded-[20px] bg-grouped-card p-4"
            >
              <Text className="font-mono text-xs text-foreground-muted">
                {draft.path} · {reviewPositionLabel(draft, m)}
              </Text>
              <Text numberOfLines={3} className="text-sm">
                {draft.body}
              </Text>
              <Text className="text-2xs text-foreground-muted">
                {draft.headSha !== pr?.headSha
                  ? gt("Branch changed · Tap to choose a new line")
                  : gt("Tap to edit")}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {reviewing && stale ? (
        <Text className="text-sm text-danger-foreground">
          <T>
            The branch changed since you wrote a comment. Choose its current
            line before submitting.
          </T>
        </Text>
      ) : null}
      {reviewing && !canSubmitComments ? (
        <Text className="text-sm text-danger-foreground">
          {gt(
            "You can no longer submit line comments on this {term, select, mr {merge request} cr {change request} other {pull request}}. Your drafts are kept here.",
            { term },
          )}
        </Text>
      ) : null}
      {submission.error || result.error || store.error ? (
        <Text selectable className="text-sm text-danger-foreground">
          {submission.error ?? result.error?.message ?? store.error}
        </Text>
      ) : null}
    </SheetContent>
  );
}
