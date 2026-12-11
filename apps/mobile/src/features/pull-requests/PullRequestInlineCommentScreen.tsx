import * as Dialog from "../../components/ui/Dialog";
import {
  useFocusEffect,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import type { DraftReviewComment } from "@solus/contracts/providers";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import {
  AppText as Text,
  AppTextInput as TextInput,
} from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { solus } from "../../runtime";
import { PullRequestSheetContent } from "./PullRequestSheetContent";
import { usePullRequestReviewDraft } from "./usePullRequestReviewDraft";
import { reviewPositionLabel } from "./pullRequestDiffComments";
import type { PullRequestParams } from "./pullRequestRef";
import { usePullRequestAccess } from "./usePullRequestAccess";
import { usePullRequestDetail } from "./usePullRequestDetail";

export type InlineCommentParams = PullRequestParams &
  Pick<DraftReviewComment, "path" | "line" | "startLine" | "side"> & {
    readonly draftId?: string;
    readonly headSha: string;
    readonly code?: string;
  };

export function PullRequestInlineCommentScreen({
  route,
}: StaticScreenProps<InlineCommentParams>) {
  const params = route.params;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const store = usePullRequestReviewDraft(params);
  const { ref } = store;
  const saved = store.draft.comments.find(
    (draft) => draft.id === params.draftId,
  );
  const [editedBody, setBody] = useState<string | null>(null);
  const body = editedBody ?? saved?.body ?? "";
  const detail = usePullRequestDetail(ref);
  const pr = detail.data?.overview.pullRequest ?? null;
  const { refresh: refreshDetail } = detail;
  useFocusEffect(refreshDetail);
  const { permissions } = usePullRequestAccess(ref.hostId, pr);
  const stale = pr !== null && pr.headSha !== params.headSha;
  const blocked =
    !body.trim() ||
    pr === null ||
    detail.error !== null ||
    stale ||
    !permissions.canInlineComment;
  const save = () => {
    if (blocked) return;
    const comment = {
      path: params.path,
      line: params.line,
      ...(params.startLine !== undefined
        ? { startLine: params.startLine }
        : {}),
      side: params.side,
      headSha: params.headSha,
      ...(params.code !== undefined ? { code: params.code } : {}),
      body,
    };
    if (saved) solus.reviewDrafts.putComment(ref, { ...comment, id: saved.id });
    else solus.reviewDrafts.addComment(ref, comment);
    if (navigation.isFocused()) navigation.goBack();
  };
  return (
    <PullRequestSheetContent
      title={saved ? gt("Edit review comment") : gt("Review comment")}
      subtitle={`#${params.number} · ${reviewPositionLabel(params, m)}`}
      footer={
        <Button
          fullWidth
          tone="contrast"
          label={gt("Save draft")}
          disabled={blocked}
          onPress={save}
        />
      }
    >
      <View className="gap-2 rounded-[20px] bg-grouped-card p-4">
        <Text className="font-mono text-xs text-foreground-muted">
          {params.path}
        </Text>
        {params.code ? (
          <Text selectable className="font-mono text-xs">
            {params.code}
          </Text>
        ) : null}
      </View>
      <TextInput
        multiline
        editable
        autoFocus
        accessibilityLabel={gt("Inline review comment")}
        placeholder={gt("Write feedback on this line…")}
        placeholderTextColorClassName="accent-foreground-muted"
        maxLength={65536}
        value={body}
        onChangeText={setBody}
        className="min-h-32 rounded-[20px] bg-grouped-card p-4 text-base text-foreground"
        style={{ textAlignVertical: "top" }}
      />
      <Text className="text-xs text-foreground-muted">
        <T>Saved comments are private until you submit your review.</T>
      </Text>
      {stale ? (
        <Text className="text-sm text-danger-foreground">
          <T>
            The branch changed. Return to the current diff and select the line
            again.
          </T>
        </Text>
      ) : null}
      {store.error || detail.error ? (
        <Text className="text-sm text-danger-foreground">
          {store.error ?? detail.error?.message}
        </Text>
      ) : null}
      {saved ? (
        <Button
          label={gt("Delete draft")}
          onPress={() =>
            Dialog.alert(
              gt("Delete this draft?"),
              gt("Your other review comments will be kept."),
              [
                { text: gt("Cancel"), style: "cancel" },
                {
                  text: gt("Delete"),
                  style: "destructive",
                  onPress: () => {
                    solus.reviewDrafts.removeComment(ref, saved.id);
                    navigation.goBack();
                  },
                },
              ],
            )
          }
        />
      ) : null}
    </PullRequestSheetContent>
  );
}
