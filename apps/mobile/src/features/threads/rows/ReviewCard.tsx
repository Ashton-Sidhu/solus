import type { ReviewState } from "@solus-mobile/features/conversation/lib/direct-review";
import { useState } from "react";
import { View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { GuideOutline } from "../../pull-requests/guide/GuideOutline";
import { ReviewGuideExcerpt } from "../../pull-requests/guide/ReviewGuideExcerpt";
import { PullRequestMarkdown } from "../../pull-requests/PullRequestMarkdown";

export function ReviewCard({ state }: { state: ReviewState }) {
  const [position, setPosition] = useState<number | null>(null);
  if (!("guide" in state))
    return (
      <AppText className="py-2 text-sm text-foreground-muted">
        {"message" in state
          ? state.message
          : state.step === "writing"
            ? "Writing review…"
            : state.step === "analyzing"
              ? "Analyzing changes…"
              : "Preparing review…"}
      </AppText>
    );
  const { guide } = state;
  const section = position === null ? null : guide.sections[position];
  return (
    <View className="my-1 gap-2 rounded-xl border border-border bg-card p-3">
      {state.status === "outdated" && <AppText>The files have changed since this review.</AppText>}
      {section && <Button label="Guide outline" tone="text" onPress={() => setPosition(null)} />}
      <AppText accessibilityRole="header" className="font-t3-semibold text-lg">
        {section?.title ?? guide.title}
      </AppText>
      <PullRequestMarkdown markdown={section?.explanation ?? guide.summary} />
      {section?.attention && <PullRequestMarkdown markdown={section.attention.note} />}
      {section ? (
        section.files.map((file) =>
          file.hunks ? (
            <ReviewGuideExcerpt key={file.path} path={file.path} patch={file.hunks} />
          ) : (
            <AppText key={file.path}>{file.path}</AppText>
          ),
        )
      ) : (
        <GuideOutline compact guide={guide} onOpen={setPosition} />
      )}
    </View>
  );
}
