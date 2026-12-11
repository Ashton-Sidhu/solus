import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import type { LinkedSession } from "@solus/contracts/linked-sessions";
import type { PullRequest } from "@solus/contracts/providers";
import { formatComposerContextReference } from "@solus-mobile/features/composer/context-references";
import { useNavigationState, useRoute } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { pullRequestComposerContext } from "../../lib/composerContext";
import { uuidv4 } from "../../lib/uuid";
import { solus } from "../../runtime";
import {
  createNewTaskDraft,
  getComposerDraftSnapshot,
  insertComposerDraftContext,
  setComposerDraftText,
  updateComposerDraftSettings,
} from "../threads/composer-drafts";
import { useOpenThread } from "../threads/thread-inspector-navigation";
import { GITHUB_TERMS } from "@solus-mobile/lib/source-control/github-links";
import {
  appendPullRequestAgentPrompt,
  pullRequestAgentPrompt,
  type PullRequestAgentTask,
} from "./pullRequestAgentTasks";
import type { PullRequestParams } from "./pullRequestRef";
import { usePullRequestConnected } from "./usePullRequestConnected";

const NO_SESSIONS: readonly LinkedSession[] = [];

function sessionScope(hostId: string) {
  return `${solus.sessionCache.scope()}:${solus.connections.state(hostId)?.sessionGeneration}`;
}

export function usePullRequestThreads(
  params: PullRequestParams,
  pr: PullRequest | null,
  filePath?: string,
) {
  const hostId = params.environmentId;
  const route = useRoute();
  const focused = useNavigationState(
    (state) => state.routes[state.index]?.key === route.key,
  );
  const sessions = solus.pullRequestChoices.sessions;
  const relations = useHostQuery(
    sessions,
    pr && focused ? sessions.key(hostId, { url: pr.url }) : null,
  );
  const threads = relations.data ?? NO_SESSIONS;
  const connected = usePullRequestConnected(hostId);
  const canOperate = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.use"),
  );
  const canCheckout = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.git.write"),
  );
  const canAsk = !connected || canOperate;
  const openThreadRoute = useOpenThread();
  const gt = useGT();
  const pending = useRef(false);
  const previousPrompts = useRef(new Map<string, string>());
  const openThread = (thread: LinkedSession) => {
    openThreadRoute({ environmentId: hostId, threadId: thread.sessionId });
  };
  const [busy, setBusy] = useState(false);
  const ask = async (
    thread?: LinkedSession,
    task: PullRequestAgentTask = "ask",
  ) => {
    if (!pr || !canAsk || pending.current) return;
    pending.current = true;
    setBusy(true);
    const scope = sessionScope(hostId);
    const result = await settle(async () => {
      if (connected && !thread && !canCheckout)
        throw new Error(
          gt(
            "Starting work from this {term, select, mr {MR} cr {change request} other {PR}} requires source control write access.",
            { term: changeRequestTermKind(GITHUB_TERMS) },
          ),
        );
      if (scope !== sessionScope(hostId)) return;
      const draftKey = thread
        ? `${hostId}:${thread.sessionId}`
        : createNewTaskDraft({
            environmentId: hostId,
            projectId: params.projectId,
          });
      if (!thread)
        updateComposerDraftSettings(draftKey, {
          workspaceSelection: {
            mode: "worktree",
            branch: pr.headRef,
            worktreePath: null,
            startFromOrigin: false,
            pullRequestReference: pr.url,
          },
        });
      const context = pullRequestComposerContext(
        {
          number: pr.number,
          title: pr.title,
          url: pr.url,
          headBranch: pr.headRef,
          baseBranch: pr.baseRef,
          state: pr.state,
          isDraft: pr.draft,
        },
        uuidv4(),
        filePath,
      );
      const draft = getComposerDraftSnapshot(draftKey);
      const attached = draft.context?.records.some(
        (record) =>
          record.kind === "review-comment" &&
          "pullRequest" in record &&
          record.pullRequest?.url === pr.url &&
          record.filePath === context.filePath,
      );
      if (
        !attached &&
        !insertComposerDraftContext(
          draftKey,
          {
            text: `${formatComposerContextReference(context)} `,
            context: { version: 1, records: [context] },
          },
          {
            text: draft.text,
            start: draft.text.length,
            end: draft.text.length,
          },
        )
      )
        throw new Error(
          gt("Remove some context from this thread's draft, then try again."),
        );
      const withContext = getComposerDraftSnapshot(draftKey);
      setComposerDraftText(
        draftKey,
        appendPullRequestAgentPrompt(
          withContext.text,
          task,
          previousPrompts.current.get(draftKey),
        ),
      );
      previousPrompts.current.set(draftKey, pullRequestAgentPrompt(task));
      if (thread) openThread(thread);
      else
        openThreadRoute({
          draft: {
            draftId: draftKey,
            title: gt("Ask about #{number}", { number: pr.number }),
          },
        });
    });
    pending.current = false;
    setBusy(false);
    if (!result.ok) {
      Dialog.alert(
        gt("Couldn't open a thread"),
        result.error instanceof Error
          ? (errorDisplayMessage(result.error, m) ?? result.error.message)
          : gt("Try again."),
      );
    }
  };
  return {
    ...relations,
    threads,
    canAsk,
    busy,
    ask,
    openThread,
  };
}
