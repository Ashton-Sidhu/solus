import { GITHUB_TERMS } from "@solus-mobile/lib/source-control/github-links";
import { Platform, Share } from "react-native";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";

interface PullRequestLink {
  readonly url: string;
  readonly title: string;
}

export function copyPullRequestLink(pr: PullRequestLink) {
  copyTextWithHaptic(pr.url, { target: `${GITHUB_TERMS.singular} link` });
}

export function sharePullRequestLink(pr: PullRequestLink) {
  Share.share(
    Platform.OS === "ios" ? { url: pr.url, title: pr.title } : { message: pr.url, title: pr.title },
  ).catch((cause: unknown) => console.error("Failed to share pull request link.", cause));
}
