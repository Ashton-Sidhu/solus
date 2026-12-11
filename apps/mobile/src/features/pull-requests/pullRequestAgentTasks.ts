import type { MenuAction } from "@react-native-menu/menu";
import { hasMergeConflicts } from "@solus-mobile/features/prs/lib/pull-request-permissions";
import { GITHUB_TERMS } from "@solus-mobile/lib/source-control/github-links";
import type { LinkedSession } from "@solus/contracts/linked-sessions";
import type { PullRequest } from "@solus/contracts/providers";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";

export type PullRequestAgentTask = "ask" | "explain" | "feedback" | "conflicts";

export function pullRequestAgentThread(
  threads: readonly LinkedSession[],
  threadId?: string,
) {
  if (threadId) return threads.find((thread) => thread.sessionId === threadId);
  return threads.length === 1 &&
    !threads[0]?.settled &&
    threads[0]?.archivedAt === null
    ? threads[0]
    : undefined;
}

export function pullRequestAgentThreadActions(
  threads: readonly LinkedSession[],
  task: PullRequestAgentTask,
  canAsk: boolean,
  resolve: MessageResolver = m,
): MenuAction[] {
  const active: MenuAction[] = [];
  const settled: MenuAction[] = [];
  for (const thread of threads) {
    const action = {
      id: `${task}:${thread.sessionId}`,
      title: thread.title,
      subtitle:
        thread.archivedAt !== null
          ? resolve(msg("Archived thread"))
          : thread.settled
            ? resolve(msg("Settled thread"))
            : resolve(msg("Continue thread")),
      image: "bubble.left.and.bubble.right",
      attributes: { disabled: task !== "ask" && thread.archivedAt !== null },
    };
    (thread.settled ? settled : active).push(action);
  }
  return [
    ...(canAsk
      ? [
          {
            id: `${task}:new`,
            title: resolve(msg("Start a new thread")),
            image: "plus",
          },
        ]
      : []),
    ...active,
    ...(settled.length
      ? [
          {
            id: `${task}:settled`,
            title: resolve(msg("Settled threads")),
            subactions: settled,
          },
        ]
      : []),
  ];
}

export function pullRequestAgentPrompt(task: PullRequestAgentTask): string {
  const { shortLabel, singular } = GITHUB_TERMS;
  switch (task) {
    case "ask":
      return "";
    case "explain":
      return `Explain this ${singular}. Read the diff and walk through its purpose, the changes, the risks, and what I should read closely before approving. Do not change any code.`;
    case "feedback":
      return `Address the actionable feedback and failing checks on this ${singular}. Fetch the latest review threads and check results, skip resolved feedback, and verify each finding before changing code. First confirm this thread is on the ${shortLabel}'s branch; if it isn't, prepare the ${shortLabel} in its own worktree. Keep the fixes focused and run the relevant checks.`;
    case "conflicts":
      return `Resolve this ${singular}'s conflicts with its base branch. First confirm this thread is on the ${shortLabel}'s branch; if it isn't, prepare the ${shortLabel} in its own worktree. Bring it up to date using this repository's convention, preserve the intent of both sides, and run the relevant checks before pushing.`;
  }
}

export function pullRequestAgentActions(
  pr: PullRequest,
  resolve: MessageResolver = m,
) {
  const term = changeRequestTermKind(GITHUB_TERMS);
  return [
    {
      task: "ask",
      title: resolve(msg("Ask a question")),
      icon: "bubble.left.and.text.bubble.right",
      disabled: false,
    },
    {
      task: "explain",
      title: resolve(
        msg(
          "Explain this {term, select, mr {MR} cr {change request} other {PR}}",
          { term },
        ),
      ),
      icon: "book",
      disabled: false,
    },
    {
      task: "feedback",
      title: resolve(msg("Address feedback")),
      icon: "wrench.and.screwdriver",
      disabled: pr.state !== "open",
    },
    {
      task: "conflicts",
      title: resolve(msg("Resolve conflicts")),
      icon: "arrow.triangle.branch",
      disabled: !hasMergeConflicts(pr),
    },
  ] as const;
}

export function appendPullRequestAgentPrompt(
  text: string,
  task: PullRequestAgentTask,
  previousPrompt?: string,
): string {
  const prompt = pullRequestAgentPrompt(task);
  const kept = !previousPrompt
    ? text
    : text === previousPrompt
      ? ""
      : text.trimEnd().endsWith(`\n\n${previousPrompt}`)
        ? text.trimEnd().slice(0, -(previousPrompt.length + 2))
        : text;
  if (!prompt || kept.trimEnd().endsWith(prompt)) return kept;
  return kept.trim().length ? `${kept.trimEnd()}\n\n${prompt}` : prompt;
}
