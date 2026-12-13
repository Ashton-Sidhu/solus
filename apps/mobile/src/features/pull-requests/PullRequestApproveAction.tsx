import { useNavigation } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { viewerMayApprove } from "@solus/contracts/pull-request-merge";
import { useGT, useMessages } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { solus } from "../../runtime";
import type { PullRequestScreen } from "./usePullRequestAction";
import { usePullRequestReviewDraft } from "./usePullRequestReviewDraft";

export function PullRequestApproveAction({ screen }: { readonly screen: PullRequestScreen }) {
  const { params, detail, permissions, action } = screen;
  const pr = detail.overview.pullRequest;
  const { ref, draft } = usePullRequestReviewDraft(params);
  const ready = useListened(solus.reviewDrafts.changes, () => solus.reviewDrafts.isLoaded(ref));
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  if (!ready || !permissions.verdicts.includes("approve") || !viewerMayApprove(pr)) return null;
  const hasDraft = draft.comments.length > 0 || !!draft.summary.trim();
  if (!hasDraft && pr.viewerApproval === "approved") {
    return <Text className="text-xs font-t3-medium text-foreground">{gt("Approved")}</Text>;
  }
  const finish = () =>
    navigation.navigate("PullRequestReview", { ...params, mode: "review", reviewedHeadSha: pr.headSha });
  const approve = async () => {
    if (solus.pullRequestActions.runningOf(ref) || !solus.reviewDrafts.isLoaded(ref)) return;
    const current = solus.reviewDrafts.draftOf(ref);
    if (current.comments.length || current.summary.trim()) return finish();
    const result = await settle(() =>
      solus.pullRequestActions.submitReview(ref, {
        verdict: "approve", headSha: pr.headSha, baseSha: pr.baseSha, body: "",
      }),
    );
    if (!result.ok) Dialog.alert(gt("Couldn't approve the pull request"), errorDisplayMessage(result.error, m) ?? gt("Try again."));
  };
  return (
    <Button
      size="compact"
      tone="text"
      label={hasDraft ? gt("Finish review") : gt("Approve")}
      disabled={action.running !== null}
      loading={action.running === "review"}
      onPress={hasDraft ? finish : () => Dialog.alert(
        gt("Confirm approve?"),
        gt("Approve #{number} at {sha}?", { number: pr.number, sha: pr.headSha.slice(0, 7) }),
        [{ text: gt("Cancel"), style: "cancel" }, { text: gt("Approve"), onPress: () => void approve() }],
      )}
    />
  );
}
