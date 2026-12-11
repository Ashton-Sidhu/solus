import type { PullRequest } from "@solus/contracts/providers";
import type { SessionPullRequestLink } from "@solus/contracts/session-pull-requests";

export interface ComposerPullRequest {
  readonly number: number;
  readonly url: string;
  readonly title: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly state: "open" | "closed" | "merged";
  readonly isDraft: boolean;
  readonly updatedAt: string;
}

const COMPOSER_PULL_REQUEST_LIMIT = 20;

export function listedComposerPullRequest(pr: PullRequest): ComposerPullRequest {
  return {
    number: pr.number,
    url: pr.url,
    title: pr.title,
    headBranch: pr.headRef,
    baseBranch: pr.baseRef,
    state: pr.state,
    isDraft: pr.draft,
    updatedAt: pr.updatedAt,
  };
}

export function linkedComposerPullRequests(
  links: ReadonlyArray<SessionPullRequestLink>,
): ComposerPullRequest[] {
  return links.flatMap(({ snapshot, missing, number, url, linkedAt }) =>
    snapshot === undefined || missing
      ? []
      : [
          {
            number,
            url,
            title: snapshot.title,
            headBranch: "",
            baseBranch: "",
            state: snapshot.state,
            isDraft: snapshot.draft,
            updatedAt: snapshot.updatedAt || new Date(linkedAt).toISOString(),
          },
        ],
  );
}

function updatedAtMs(pr: ComposerPullRequest): number {
  return Date.parse(pr.updatedAt) || 0;
}

export function matchComposerPullRequests(input: {
  readonly listed: ReadonlyArray<ComposerPullRequest>;
  readonly linked: ReadonlyArray<ComposerPullRequest>;
  readonly query: string;
}): ComposerPullRequest[] {
  const { listed } = input;
  if (/^\d*$/.test(input.query)) {
    const byUrl = new Map<string, ComposerPullRequest>();
    for (const pr of [...listed, ...input.linked]) {
      if (String(pr.number).includes(input.query) && !byUrl.has(pr.url)) byUrl.set(pr.url, pr);
    }
    const linkedUrls = new Set(input.linked.map((pr) => pr.url));
    const isExact = (pr: ComposerPullRequest) => String(pr.number) === input.query;
    return [...byUrl.values()]
      .sort(
        (left, right) =>
          Number(isExact(right)) - Number(isExact(left)) ||
          Number(linkedUrls.has(right.url)) - Number(linkedUrls.has(left.url)) ||
          updatedAtMs(right) - updatedAtMs(left),
      )
      .slice(0, COMPOSER_PULL_REQUEST_LIMIT);
  }
  const words = input.query.toLowerCase().split(/\s+/u).filter(Boolean);
  const byUrl = new Map<string, ComposerPullRequest>();
  for (const pr of listed) {
    if (
      !byUrl.has(pr.url) &&
      words.every((word) =>
        `${pr.title} ${pr.headBranch} ${pr.baseBranch}`.toLowerCase().includes(word),
      )
    ) {
      byUrl.set(pr.url, pr);
    }
  }
  const matches = [...byUrl.values()].sort(
    (left, right) => right.updatedAt.localeCompare(left.updatedAt),
  );
  const linked = input.linked.flatMap((pr) => {
    const match = byUrl.get(pr.url);
    if (match !== undefined) return [match];
    const text = `#${pr.number} ${pr.title} ${pr.headBranch}`.toLowerCase();
    return words.every((word) => text.includes(word)) ? [pr] : [];
  });
  const linkedUrls = new Set(linked.map((pr) => pr.url));
  return [...linked, ...matches.filter((pr) => !linkedUrls.has(pr.url))].slice(
    0,
    COMPOSER_PULL_REQUEST_LIMIT,
  );
}
