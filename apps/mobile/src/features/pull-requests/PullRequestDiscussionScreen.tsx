import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import {
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { T, useGT, useMessages } from "gt-react-native";
import { ScrollView, View } from "react-native";
import { NativeScrollViewMarker as ScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { AppText as Text } from "../../components/ui/AppText";
import { AppBar } from "../../components/ui/AppBar";
import { Button } from "../../components/ui/Button";
import { compareTimestamps, relativeTime } from "../../lib/time";
import {
  PullRequestMarkdown,
  PullRequestMarkdownRepository,
} from "./PullRequestMarkdown";
import { PullRequestAvatar } from "./PullRequestPresentation";
import { usePullRequestRef, type PullRequestParams } from "./pullRequestRef";
import { usePullRequestDetail } from "./usePullRequestDetail";

type DiscussionParams = PullRequestParams & { readonly discussionId: string };

export function PullRequestDiscussionScreen({
  route,
}: StaticScreenProps<DiscussionParams>) {
  const params = route.params;
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const detail = usePullRequestDetail(usePullRequestRef(params));
  const thread = detail.data?.threads.find(
    (thread) => thread.id === params.discussionId,
  );
  const threadsReading = detail.data?.reading?.includes("threads") ?? true;
  const loading =
    !thread && (detail.isPending || threadsReading) && detail.error === null;
  const comments = [...(thread?.comments ?? [])].sort((left, right) =>
    compareTimestamps(left.createdAt, right.createdAt),
  );
  return (
    <PullRequestMarkdownRepository
      params={params}
      changeRequest={detail.data?.overview.pullRequest}
    >
      <View className="flex-1 bg-screen">
        <AppBar
          title={gt("Discussion")}
          subtitle={`#${params.number}`}
          onBack={() => navigation.goBack()}
        />
        <ScrollViewMarker style={{ flex: 1 }}>
          <ScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
          >
            {loading ? <AppActivityIndicator /> : null}
            {thread ? (
              <View className="gap-2 pb-4">
                <Text
                  selectable
                  className="font-mono text-xs text-foreground-muted"
                >
                  {thread.filePath}
                  {thread.line ? `:${thread.line}` : ""}
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {thread.isResolved
                    ? gt("Resolved", { $context: "review thread state" })
                    : gt("Unresolved", { $context: "review thread state" })}
                  {thread.isOutdated
                    ? ` · ${gt("Outdated", { $context: "review thread state" })}`
                    : ""}
                </Text>
                <Button
                  label={gt("View file diff")}
                  onPress={() =>
                    navigation.navigate("PullRequestFile", {
                      ...params,
                      path: thread.filePath,
                    })
                  }
                />
              </View>
            ) : !loading ? (
              <Text>
                <T>This discussion is no longer available.</T>
              </Text>
            ) : null}
            {comments.map((comment) => (
              <View
                key={comment.id}
                className="gap-3 border-b border-border-subtle py-4"
              >
                <View className="flex-row items-center gap-2">
                  <PullRequestAvatar
                    actor={{
                      login: comment.author,
                      avatarUrl: comment.authorAvatarUrl ?? null,
                    }}
                    size={28}
                  />
                  <Text className="min-w-0 flex-1 text-sm font-t3-medium">
                    {comment.author || gt("Unknown author")}
                  </Text>
                  <Text className="text-2xs text-foreground-muted">
                    {relativeTime(comment.createdAt, undefined, messages)}
                  </Text>
                </View>
                <PullRequestMarkdown markdown={comment.body} />
              </View>
            ))}
            {detail.error ? (
              <Text selectable className="py-4 text-sm text-danger-foreground">
                {detail.error.message}
              </Text>
            ) : null}
          </ScrollView>
        </ScrollViewMarker>
      </View>
    </PullRequestMarkdownRepository>
  );
}
