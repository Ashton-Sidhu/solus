import type { AgentId } from "@solus/contracts/types";
import { fileNameQuery, isProseQuery, nameSearchFilter } from "@solus/client-core/composer-name-search";
import { mcpListPlace } from "@solus/client-core/mcp-scope";
import { skillCommandLine, type IntegrationSkill } from "@solus/contracts/integrations/skills";
import { projectFolderMarkdown } from "@solus/contracts/project-folder-reference";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import {
  formatComposerContextReference,
  threadContextRecord,
} from "@solus-mobile/features/composer/context-references";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { selectProjectId, selectProjectRoot, selectWorkingDirectory } from "@solus-mobile/features/conversation/meta-answers";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { COMPOSER_CONTEXT_MAX_RECORDS } from "@solus-mobile/lib/client/contracts/composerContext";
import { isInsideMarkdownCode } from "@solus-mobile/lib/shared/composerContextReferences";
import {
  detectComposerTrigger,
  replaceTextRange,
  serializeComposerFileLink,
  type ComposerTrigger,
} from "@solus-mobile/lib/shared/composerTrigger";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type RefObject } from "react";

import * as Dialog from "../../components/ui/Dialog";
import type { ComposerEditorHandle, ComposerEditorSelection } from "../../components/ComposerEditor";
import { m, type MessageResolver } from "../../i18n/messages";
import { pullRequestComposerContext } from "../../lib/composerContext";
import {
  linkedComposerPullRequests,
  listedComposerPullRequest,
  matchComposerPullRequests,
} from "../../lib/composerPullRequests";
import { uuidv4 } from "../../lib/uuid";
import { solus } from "../../runtime";
import { useDebouncedValue } from "../files/useDebouncedValue";
import { useComposerSkillText } from "./use-composer-skill-text";
import { useComposerRepositories } from "./use-composer-repositories";
import type { ComposerCommandItem } from "./ComposerCommandPopover";
import {
  getComposerDraftSnapshot,
  rememberComposerDraftSelection,
  setComposerDraftContext,
  useComposerDraftCaret,
} from "./composer-drafts";
import { matchRepositoryItems, matchSessionItems } from "./composer-mention-items";
import { useComposerPathSearch } from "./composer-path-search";

const NO_ROWS: readonly SessionRow[] = [];
const USAGE_LIMITS_COMMAND = "usage-limits";

interface ShownTrigger {
  readonly text: string;
  readonly trigger: ComposerTrigger;
}

/**
 * The trigger at the caret. An `@` search that is already open stays open across spaces.
 * An older `@` in the prose never opens again.
 */
export function detectComposerMenuTrigger(text: string, caret: number, shown?: ShownTrigger) {
  const open = shown?.trigger.kind === "path" ? shown : undefined;
  // React Native reports the text before the caret. Until then, an edit at the open search moves the caret with it.
  const after = open?.text.slice(open.trigger.rangeEnd);
  const cursor =
    after !== undefined && text !== open?.text && text.endsWith(after) ? text.length - after.length : caret;
  const trigger = detectComposerTrigger(text, cursor) ?? (open ? continuedSearch(text, cursor, open) : null);
  return trigger && !isInsideMarkdownCode(text, cursor) ? trigger : null;
}

function continuedSearch(text: string, cursor: number, { text: before, trigger }: ShownTrigger): ComposerTrigger | null {
  const { rangeStart } = trigger;
  if (cursor <= rangeStart || !text.startsWith(before.slice(0, rangeStart + 1))) return null;
  const query = text.slice(rangeStart + 1, cursor);
  return /^\s|[\n\r]/.test(query) ? null : { kind: "path", query, rangeStart, rangeEnd: cursor };
}

const PULL_REQUEST_STATE_LABELS = {
  open: msg("open", { $context: "pull request state" }),
  closed: msg("closed", { $context: "pull request state" }),
  merged: msg("merged", { $context: "pull request state" }),
} as const;

export function buildComposerSlashCommandItems(
  input: {
    readonly query: string;
    readonly atMessageStart: boolean;
    readonly skills?: readonly IntegrationSkill[];
    readonly offersUsageLimits: boolean;
  },
  resolve: MessageResolver = m,
): ComposerCommandItem[] {
  const query = input.query.toLowerCase();
  const commands: Array<readonly [string, string]> = [["model", resolve(msg("Switch model"))]];
  if (input.atMessageStart && input.offersUsageLimits) {
    commands.push([USAGE_LIMITS_COMMAND, resolve(msg("Show this provider's usage limits"))]);
  }
  const items: ComposerCommandItem[] = commands
    .filter(([command]) => command.includes(query))
    .map(([command, description]) => ({
      id: `cmd:${command}`,
      type: "slash-command",
      command,
      label: `/${command}`,
      description,
    }));
  if (input.atMessageStart) {
    for (const skill of input.skills ?? []) {
      if (!skill.command.includes(query)) continue;
      items.push({
        id: `skill:${skill.integrationId}:${skill.uri}`,
        type: "slash-command",
        command: skillCommandLine(skill).slice(1),
        label: skill.command,
        description: skill.description,
      });
    }
  }
  return items;
}

export function resolveComposerCommandSelection(input: {
  readonly draftMessage: string;
  readonly trigger: Pick<ComposerTrigger, "rangeStart" | "rangeEnd">;
  readonly item: ComposerCommandItem;
}): { readonly text: string; readonly cursor: number } {
  const { draftMessage, trigger, item } = input;
  let replacement = "";
  if (item.type === "path") {
    const link = item.projectFolder
      ? projectFolderMarkdown(item.path)
      : serializeComposerFileLink(item.path);
    replacement = `${link} `;
  } else if (item.type === "slash-command") {
    replacement = `/${item.command} `;
  }
  return replaceTextRange(draftMessage, trigger.rangeStart, trigger.rangeEnd, replacement);
}

export type ComposerCommandMenuInput = Parameters<typeof useComposerCommandMenu>[0];

const shownTriggers = new Map<string, ShownTrigger>();

function shownTrigger(ownerKey: string, text: string, caret: { start: number; end: number }): ComposerTrigger | null {
  const previous = shownTriggers.get(ownerKey);
  const trigger = caret.start === caret.end ? detectComposerMenuTrigger(text, caret.end, previous) : null;
  if (trigger === null) {
    shownTriggers.delete(ownerKey);
    return null;
  }
  const shown = previous?.trigger;
  if (
    shown?.kind === trigger.kind &&
    shown.query === trigger.query &&
    shown.rangeStart === trigger.rangeStart &&
    shown.rangeEnd === trigger.rangeEnd
  ) {
    if (previous?.text !== text) shownTriggers.set(ownerKey, { text, trigger: shown });
    return shown;
  }
  shownTriggers.set(ownerKey, { text, trigger });
  return trigger;
}

function useComposerPullRequestList(
  hostId: string,
  folderPath: string | null,
  query: string | null,
) {
  const debouncedQuery = useDebouncedValue(query, 180);
  const listQuery =
    query === null || /^\d*$/.test(query) ? "" : debouncedQuery === query ? query.trim() : null;
  const list = useHostQuery(
    solus.pullRequests.lists,
    folderPath !== null && query !== null && listQuery !== null
      ? solus.pullRequests.listKey(hostId, { state: "all", query: listQuery })
      : null,
  );
  const project =
    list.data?.projects.find((candidate) => candidate.projectPath === folderPath) ?? null;
  return {
    prs: project?.kind === "page" ? project.prs : null,
    isPending: query !== null && (listQuery === null || list.isPending),
    isUnavailable:
      (list.data !== null && project === null) || project?.kind === "unavailable",
    error: project?.kind === "error" ? project.message : (list.error?.message ?? null),
  };
}

function useComposerSkills(hostId: string, store: ConversationStore, cwd: string, trigger: ComposerTrigger | null) {
  const projectId = useConversationMeta(store, selectProjectId);
  const skills = solus.conversationResources.skills;
  return useHostQuery(
    skills,
    trigger?.kind === "slash-command" && trigger.rangeStart === 0
      ? skills.key(hostId, mcpListPlace(projectId, cwd) ?? null)
      : null,
  );
}

export function useComposerCommandMenu({
  ownerKey,
  hostId,
  sessionId,
  store,
  provider,
  editor,
  offersUsageLimits,
  enabled = true,
  onChangeDraftMessage,
  onUsageLimits,
  onOpenModelPicker,
}: {
  readonly ownerKey: string | null;
  readonly hostId: string;
  readonly sessionId: string | null;
  readonly store: ConversationStore;
  readonly provider: AgentId;
  readonly editor: RefObject<ComposerEditorHandle | null>;
  readonly offersUsageLimits: boolean;
  readonly enabled?: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onUsageLimits: () => void;
  readonly onOpenModelPicker: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [now] = useState(() => Date.now());
  const trigger = useComposerDraftCaret(enabled ? ownerKey : null, (text, caret) =>
    ownerKey === null ? null : shownTrigger(ownerKey, text, caret),
  );
  const mentions = trigger?.kind === "path";
  const sessionRows = useListened(solus.sessionList.changes, () =>
    mentions ? solus.sessionList.rows() : NO_ROWS,
  );
  const projectCwd = useConversationMeta(store, selectWorkingDirectory);
  const projectRoot = useConversationMeta(store, selectProjectRoot);
  const local = useComposerSkillText(hostId, store, provider, ownerKey, trigger, editor, onChangeDraftMessage);
  const skillList = useComposerSkills(hostId, store, projectCwd, trigger);
  const repositories = useComposerRepositories({
    store,
    hostId,
    sessionId,
    cwd: mentions && trigger.query.trim() ? projectCwd : null,
    projectRoot,
  });
  const setSelection = (next: ComposerEditorSelection, text: string) => {
    if (ownerKey !== null) rememberComposerDraftSelection(ownerKey, text, next);
  };
  const pathSearch = useComposerPathSearch({
    environmentId: hostId,
    cwd: mentions ? projectCwd : null,
    threadId: sessionId,
    isDraft: sessionId === null,
    query: mentions ? trigger.query : null,
  });
  const pullRequestList = useComposerPullRequestList(
    hostId,
    projectRoot,
    trigger?.kind === "pull-request" ? trigger.query : null,
  );

  const items = ((): ComposerCommandItem[] => {
    if (!trigger) return [];

    if (trigger.kind === "pull-request") {
      if (projectRoot === null) return [];
      return matchComposerPullRequests({
        listed: pullRequestList.prs?.map(listedComposerPullRequest) ?? [],
        linked: linkedComposerPullRequests(
          sessionId === null
            ? []
            : (solus.sessionList.row(threadKey(hostId, sessionId))?.pullRequests ?? []),
        ),
        query: trigger.query,
      }).map((pullRequest) => ({
        id: `pr:${pullRequest.url}`,
        type: "pull-request",
        pullRequest,
        label: `#${pullRequest.number}`,
        description: `${pullRequest.isDraft ? gt("Draft", { $context: "pull request state" }) : messages(PULL_REQUEST_STATE_LABELS[pullRequest.state])} · ${pullRequest.title}`,
      }));
    }

    if (trigger.kind === "skill-text") {
      const query = trigger.query.toLowerCase();
      return local.skills
        .filter(skill => skill.name.toLowerCase().includes(query))
        .map(skill => ({
          id: `local:${skill.name}`,
          type: "skill-text",
          skill,
          label: `:${skill.name}`,
          description: skill.description,
        }));
    }

    if (trigger.kind === "slash-command") {
      return buildComposerSlashCommandItems(
        {
          query: trigger.query,
          atMessageStart: trigger.rangeStart === 0,
          skills: skillList.data ?? [],
          offersUsageLimits,
        },
        messages,
      );
    }

    if (trigger.kind === "path") {
      const files = nameSearchFilter(fileNameQuery(trigger.query));
      return [
        ...matchSessionItems({
          rows: sessionRows,
          hostId,
          sessionId,
          query: trigger.query,
          now,
          description: gt("Session", { $context: "noun, search result type" }),
        }),
        ...matchRepositoryItems({
          repositories,
          query: trigger.query,
        }),
        ...pathSearch.entries.filter((entry) => files(entry.label ?? entry.path, entry.path)).map((entry) => {
          const parts = (entry.label ?? entry.path).normalize("NFC").split("/");
          return {
            id: `path:${entry.path}`,
            type: "path" as const,
            path: entry.path,
            kind: entry.kind,
            label: parts[parts.length - 1] ?? entry.path,
            description: parts.length > 1 ? parts.slice(0, -1).join("/") : "",
          };
        }),
      ];
    }

    return [];
  })();

  const lastFound = useRef("");
  const hasItems = items.length > 0;
  const isSearching = pathSearch.isPending;
  useEffect(() => {
    if (ownerKey === null || trigger?.kind !== "path") return;
    if (hasItems) lastFound.current = trigger.query;
    else if (!isSearching && isProseQuery(trigger.query, lastFound.current)) shownTriggers.delete(ownerKey);
  }, [ownerKey, trigger, hasItems, isSearching]);

  if (trigger?.kind === "skill-text") {
    return {
      trigger, items, isLoading: local.isLoading, error: local.error,
      onSelect(item: ComposerCommandItem) {
        if (item.type === "skill-text") void local.insert(item.skill);
      },
    };
  }

  const tooManyContextItems = () =>
    Dialog.alert(
      gt("Too many context items"),
      gt("Remove some context from the draft and try again."),
    );

  const onSelect = (item: ComposerCommandItem) => {
    if (!trigger || ownerKey === null) return;
    const draftMessage = getComposerDraftSnapshot(ownerKey).text;
    if (item.type === "session") {
      if (trigger.kind !== "path") return;
      const record = threadContextRecord(item, item.label);
      const existing = getComposerDraftSnapshot(ownerKey).context?.records ?? [];
      const alreadyAttached = existing.some((entry) => entry.contextId === record.contextId);
      if (!alreadyAttached && existing.length >= COMPOSER_CONTEXT_MAX_RECORDS) {
        tooManyContextItems();
        return;
      }
      const result = replaceTextRange(
        draftMessage,
        trigger.rangeStart,
        trigger.rangeEnd,
        `${formatComposerContextReference(record)} `,
      );
      onChangeDraftMessage(result.text);
      if (!alreadyAttached) {
        const draft = getComposerDraftSnapshot(ownerKey);
        setComposerDraftContext(ownerKey, {
          version: 1,
          records: [...(draft.context?.records ?? []), record],
        });
      }
      setSelection({ start: result.cursor, end: result.cursor }, result.text);
      return;
    }
    if (item.type === "pull-request") {
      if (
        trigger.kind !== "pull-request" ||
        !items.some((candidate) => candidate.id === item.id)
      )
        return;
      const { number, title, url, headBranch, baseBranch, state, isDraft } = item.pullRequest;
      const record = pullRequestComposerContext(
        { number, title, url, headBranch, baseBranch, state, isDraft },
        uuidv4(),
      );
      if (
        (getComposerDraftSnapshot(ownerKey).context?.records.length ?? 0) >=
        COMPOSER_CONTEXT_MAX_RECORDS
      ) {
        tooManyContextItems();
        return;
      }
      const result = replaceTextRange(
        draftMessage,
        trigger.rangeStart,
        trigger.rangeEnd,
        `${formatComposerContextReference(record)} `,
      );
      onChangeDraftMessage(result.text);
      const draft = getComposerDraftSnapshot(ownerKey);
      setComposerDraftContext(ownerKey, {
        version: 1,
        records: [...(draft.context?.records ?? []), record],
      });
      setSelection({ start: result.cursor, end: result.cursor }, result.text);
      return;
    }

    const clearTriggerThen = (action: () => void) => {
      const cleared = replaceTextRange(draftMessage, trigger.rangeStart, trigger.rangeEnd, "");
      setSelection({ start: cleared.cursor, end: cleared.cursor }, cleared.text);
      onChangeDraftMessage(cleared.text);
      action();
    };
    if (item.type === "slash-command" && item.command === "model") {
      clearTriggerThen(onOpenModelPicker);
      return;
    }
    if (item.type === "slash-command" && item.command === USAGE_LIMITS_COMMAND) {
      clearTriggerThen(onUsageLimits);
      return;
    }

    const result = resolveComposerCommandSelection({ draftMessage, trigger, item });
    setSelection({ start: result.cursor, end: result.cursor }, result.text);
    onChangeDraftMessage(result.text);
  };

  return {
    trigger,
    items,
    isLoading:
      trigger?.kind === "pull-request" ? pullRequestList.isPending : skillList.isPending || pathSearch.isPending,
    error:
      trigger?.kind === "pull-request"
        ? projectRoot === null || pullRequestList.isUnavailable
          ? gt("Pull requests are unavailable for this project.")
          : pullRequestList.error
        : null,
    onSelect,
  };
}
