import type { Session } from "@solus/contracts/types";
import { getWorkspaceContext } from "../../../contexts";
import type { SessionDraft } from "../../../contexts/workspace/session-draft.svelte";
import { toasts } from "../../../lib/toasts";

interface GoalCommandOptions {
  isReadOnly: () => boolean;
  targetTabId: () => string | undefined;
  draftId: () => string | undefined;
  sendPrompt: (text: string) => boolean;
  clearComposer: () => void;
  refocusComposer: () => void;
}

const ANTIGRAVITY_GOAL_CHANGE =
  "Antigravity cannot pause, resume, edit, or clear a goal. Use Stop, then tell Antigravity to stop pursuing it.";

function isGoalChange(argument: string): boolean {
  return /^(?:clear|pause|resume|edit|edit .*)$/s.test(argument);
}

export function createGoalCommand(options: GoalCommandOptions) {
  const session = getWorkspaceContext();
  const router = session.router;

  /** Sends the objective as the first message. The host sets the goal when the thread starts. */
  function sendObjective(source: SessionDraft | Session, objective: string) {
    const previous = source.pendingGoalObjective;
    source.pendingGoalObjective = objective;
    if (options.sendPrompt(objective)) return;
    source.pendingGoalObjective = previous;
    // The send can fail after the draft became a session with the same id.
    const started = session.sessions.byId[source.id];
    if (started) started.pendingGoalObjective = previous;
  }

  function handleBeforeThread(source: SessionDraft | Session, argument: string, notify: (message: string) => void) {
    const provider = source.run.provider ?? session.defaultRunConfig.provider;
    if (argument.length > 4000 && provider !== "antigravity") {
      notify("Goal objectives must be 4,000 characters or fewer.");
    } else if (argument && !isGoalChange(argument)) {
      if (provider === "antigravity") options.sendPrompt(`/goal ${argument}`);
      else sendObjective(source, argument);
      return;
    } else {
      options.clearComposer();
      if (!argument) notify("No goal is defined for this session yet.");
      else if (provider === "antigravity") notify(ANTIGRAVITY_GOAL_CHANGE);
      else notify(provider === "codex" ? "Define a goal before changing it." : "Goal changes are only supported for Codex sessions.");
    }
    options.refocusComposer();
  }

  async function handleGoalCommand(argument: string) {
    if (options.isReadOnly()) return;
    const goalTabId = options.targetTabId();
    const normalized = argument.trim();
    if (!goalTabId) {
      const draft = session.drafts.sessionDrafts.get(options.draftId() ?? "");
      if (draft) handleBeforeThread(draft, normalized, (message) => toasts.info(message));
      return;
    }
    const goalSession = session.sessionFor(goalTabId);
    if (!goalSession) return;
    if (!goalSession.agentSessionId) {
      handleBeforeThread(goalSession, normalized, (message) => session.addSystemMessage(message, goalTabId));
      return;
    }
    const goalSessionId = goalSession.id;
    const isCodexGoal = goalSession.run.provider === "codex";

    if (goalSession.run.provider === "antigravity" && normalized && normalized !== "edit") {
      if (isGoalChange(normalized)) {
        options.clearComposer();
        session.addSystemMessage(ANTIGRAVITY_GOAL_CHANGE, goalTabId);
        options.refocusComposer();
      } else {
        options.sendPrompt(`/goal ${normalized}`);
      }
      return;
    }

    if (!normalized) {
      options.clearComposer();
      await session.refreshThreadGoal(goalSessionId);
      if (session.sessionFor(goalTabId)?.goal) {
        session.revealGoal(goalTabId);
      } else {
        session.addSystemMessage(
          "No goal is defined for this session yet.",
          goalTabId,
        );
      }
      options.refocusComposer();
      return;
    }

    try {
      if (!isCodexGoal) await session.refreshThreadGoal(goalSessionId);
      if (normalized === "clear") {
        if (!isCodexGoal) {
          options.clearComposer();
          session.addSystemMessage(
            "Clearing goals is only supported for Codex sessions.",
            goalTabId,
          );
          options.refocusComposer();
          return;
        }
        options.clearComposer();
        await session.clearThreadGoal(goalSessionId);
        if (router.params("goal")?.sessionId === goalSessionId) {
          router.close("goal");
        }
      } else if (normalized === "pause" || normalized === "resume") {
        if (!isCodexGoal) {
          options.clearComposer();
          session.addSystemMessage(
            "Pausing goals is only supported for Codex sessions.",
            goalTabId,
          );
          options.refocusComposer();
          return;
        }
        options.clearComposer();
        await session.setThreadGoal(goalSessionId, {
          status: normalized === "pause" ? "paused" : "active",
        });
        session.revealGoal(goalTabId);
      } else if (normalized === "edit") {
        if (!isCodexGoal) {
          options.clearComposer();
          session.addSystemMessage(
            "Editing goals is only supported for Codex sessions.",
            goalTabId,
          );
          options.refocusComposer();
          return;
        }
        options.clearComposer();
        await session.refreshThreadGoal(goalSessionId);
        if (goalSession.goal) session.revealGoal(goalTabId);
      } else {
        if (!isCodexGoal && normalized.startsWith("edit ")) {
          options.clearComposer();
          session.addSystemMessage(
            "Editing goals is only supported for Codex sessions.",
            goalTabId,
          );
          options.refocusComposer();
          return;
        }
        const objective = normalized.startsWith("edit ")
          ? normalized.slice(5).trim()
          : normalized;
        if (!objective || objective.length > 4000) {
          session.addSystemMessage(
            "Goal objectives must be between 1 and 4,000 characters.",
            goalTabId,
          );
          options.refocusComposer();
          return;
        }
        const currentGoal = session.sessionFor(goalTabId)?.goal;
        if (!isCodexGoal && currentGoal) {
          options.clearComposer();
          session.addSystemMessage(
            "Editing goals is only supported for Codex sessions.",
            goalTabId,
          );
          options.refocusComposer();
          return;
        }
        const promptFollows = normalized.startsWith("edit ") ? undefined : true;
        if (currentGoal)
          await session.setThreadGoal(goalSessionId, {
            objective,
            status: "active",
            promptFollows,
          });
        else await session.createThreadGoal(goalSessionId, objective, { promptFollows });
        session.revealGoal(goalTabId);
        if (promptFollows) options.sendPrompt(objective);
        else options.clearComposer();
      }
    } catch (error) {
      session.addSystemMessage(
        `Couldn't update goal: ${error instanceof Error ? error.message : String(error)}`,
        goalTabId,
      );
    }
    options.refocusComposer();
  }

  return handleGoalCommand;
}
