import type { PrStack } from "@solus/contracts/providers";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { PullRequestParams } from "./pullRequestRef";

export function pullRequestStackMerge(
  stack: PrStack,
  number: number,
  resolve: MessageResolver = m,
) {
  const position = stack.layers.findIndex((layer) => layer.number === number);
  const layers = stack.layers.slice(0, position + 1).filter((layer) => layer.state !== "merged");
  const heads = layers.flatMap((layer) =>
    layer.headSha ? [{ number: layer.number, headSha: layer.headSha }] : [],
  );
  const reason =
    position < 0
      ? resolve(msg("This pull request is no longer in the stack. Refresh it."))
      : stack.layers[position]?.state !== "open" || layers.length === 0
        ? resolve(msg("There are no open layers to merge through this pull request."))
        : layers.some((layer) => layer.state !== "open")
          ? resolve(msg("Reopen the closed layers before merging this stack."))
          : layers.some((layer) => layer.draft)
            ? resolve(msg("Mark every layer being merged ready for review."))
            : heads.length !== layers.length
              ? resolve(msg("Refresh the stack to load its latest revisions before merging."))
              : null;
  return { position: position + 1, layers, heads, reason };
}

export function pullRequestLayerParams(params: PullRequestParams, number: number): PullRequestParams {
  const { navigationUrl: _url, navigationId: _id, ...layer } = params;
  return { ...layer, number };
}
