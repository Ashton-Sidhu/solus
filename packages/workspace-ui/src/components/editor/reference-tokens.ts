import {
  AGENT_IDS,
  type AgentId,
  type PlanReference,
  type SessionReference,
  type WorkReference,
} from "@solus/contracts/types";
import {
  parsePersonMentionHref,
  personMentionMarkdown,
  type PersonMention,
} from "@solus/contracts/mentions";
import { sessionReferenceMarkdown } from "@solus/contracts/session-link";
import {
  hostReferenceMarkdown,
  parseHostHref,
  type HostReference,
} from "@solus/contracts/host-link";
import {
  parsePullRequestReferenceHref,
  pullRequestReferenceHref,
  type PullRequestReference,
} from "@solus/contracts/providers";

import { hostPathBaseName } from "@solus/contracts/host-path";
import { projectFolderMarkdown, projectFolderPath } from "@solus/contracts/project-folder-reference";

export interface FileReferenceToken {
  kind: "file";
  path: string;
  name: string;
  projectFolder?: true;
}

export interface PlanReferenceToken extends PlanReference {
  kind: "plan";
}

export interface WorkReferenceToken extends WorkReference {
  kind: "work";
}

/** A pull request of another folder of the session also names its
 *  repository and that folder (`PullRequestReference`). */
export interface PrReferenceToken extends PullRequestReference {
  kind: "pr";
  title: string;
}

/** `#12`, or `api#12` for a pull request of another repository of the session. */
export function prReferencePrefix(token: Pick<PrReferenceToken, "number" | "repo">): string {
  return `${token.repo?.repo ?? ""}#${token.number}`;
}

export interface SlashReferenceToken {
  kind: "slash";
  command: string;
}

export interface SessionReferenceToken extends SessionReference {
  kind: "session";
}

/** Tasks and automations are pointers only: the chip carries the id so the
 *  label can be re-resolved at render, and the markdown link carries enough
 *  text for the agent to act on it without a store lookup. */
export interface TaskReferenceToken {
  kind: "task";
  taskId: string;
  title: string;
}

export interface AutomationReferenceToken {
  kind: "automation";
  automationId: string;
  title: string;
}

/** An organization member, by user id; the name is the one saved with it. */
export interface PersonReferenceToken extends PersonMention {
  kind: "person";
}

/** A host, by server id, with what the client knew of it when the chip was
 *  made. */
export interface HostReferenceToken extends HostReference {
  kind: "host";
}

/** A code-host account, written the way the host reads a mention: `@login`.
 *  Plain text, never a chip, so the host notifies the person. */
export interface LoginReferenceToken {
  kind: "login";
  login: string;
}

export type ReferenceToken =
  | FileReferenceToken
  | PlanReferenceToken
  | WorkReferenceToken
  | PrReferenceToken
  | SlashReferenceToken
  | SessionReferenceToken
  | TaskReferenceToken
  | AutomationReferenceToken
  | PersonReferenceToken
  | HostReferenceToken
  | LoginReferenceToken;

export interface ReferenceTokenRange {
  from: number;
  to: number;
  token: ReferenceToken;
}

export interface ReferenceParseOptions {
  slashCommands?: Iterable<string>;
  /** Only these kinds are references; other text stays text. A comment reads
   *  `@name` as prose, so it keeps only its mentions. */
  kinds?: ReadonlySet<ReferenceToken["kind"]>;
}

const CUSTOM_REFERENCE_RE =
  /\[((?:\\.|[^\]\\\n])*)\]\(((?:(?:plan|work|pr|session|task|automation|person|host):\/\/|%2F|%5C%5C|[A-Za-z]%3A)[^)\s]*)\)/g;
// `@"my file.ts"` is the form for a path with whitespace — the same quoting the
// Claude Code CLI uses — so the token does not end at the first space.
const FILE_REFERENCE_RE = /(^|\s)@(?:"([^"\n]+)"|([^\s"]\S*))/g;
const SLASH_REFERENCE_RE = /(^|\s)(\/[a-zA-Z-]+(?::[a-zA-Z-]+)*)/g;

function isPlanStatus(value: string): value is PlanReference["status"] {
  return value === "pending" || value === "accepted" || value === "rejected";
}

export function isWorkType(value: string): value is WorkReference["type"] {
  return value === "doc" || value === "slides" || value === "artifact";
}

export function isAgentId(value: string): value is AgentId {
  return AGENT_IDS.some((id) => id === value);
}

function basename(path: string): string {
  const stripped = path.replace(/\/+$/, "");
  const index = Math.max(stripped.lastIndexOf("/"), stripped.lastIndexOf("\\"));
  return index === -1 ? stripped : stripped.slice(index + 1);
}

function escapeLabel(label: string): string {
  return label.replaceAll("[", "\\[").replaceAll("]", "\\]");
}

function unescapeLabel(label: string): string {
  return label.replaceAll("\\[", "[").replaceAll("\\]", "]");
}

function stringParam(url: URL, name: string): string | null {
  const value = url.searchParams.get(name);
  return value?.trim() ? value : null;
}

function parseCustomReference(label: string, href: string): ReferenceToken | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  const title = unescapeLabel(label);
  if (url.protocol === "plan:") {
    const planId = stringParam(url, "planId");
    const sessionId = stringParam(url, "sessionId");
    const planToolUseId = stringParam(url, "planToolUseId");
    const status = url.searchParams.get("status") ?? "pending";
    if (
      !planId ||
      !sessionId ||
      !planToolUseId ||
      !isPlanStatus(status)
    )
      return null;
    return {
      kind: "plan",
      planId,
      sessionId,
      planToolUseId,
      title,
      status,
    };
  }

  if (url.protocol === "work:") {
    const workId = stringParam(url, "workId");
    const type = url.searchParams.get("type") ?? "doc";
    if (!workId || !isWorkType(type)) return null;
    return {
      kind: "work",
      workId,
      title,
      type,
    };
  }

  if (url.protocol === "pr:") {
    const reference = parsePullRequestReferenceHref(href);
    if (!reference) return null;
    const prefix = prReferencePrefix(reference).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return {
      kind: "pr",
      ...reference,
      title: title.replace(new RegExp(`^${prefix}\\s*`), ""),
    };
  }

  if (url.protocol === "session:") {
    const sessionId = stringParam(url, "sessionId");
    const provider = url.searchParams.get("provider");
    if (!sessionId || !provider || !isAgentId(provider)) return null;
    const token: SessionReferenceToken = {
      kind: "session",
      sessionId,
      provider,
      title,
      cwd: url.searchParams.get("cwd") ?? "",
    };
    const serverId = url.searchParams.get("serverId");
    if (serverId) token.serverId = serverId;
    return token;
  }

  if (url.protocol === "task:") {
    const taskId = stringParam(url, "taskId");
    if (!taskId) return null;
    return { kind: "task", taskId, title };
  }

  if (url.protocol === "automation:") {
    const automationId = stringParam(url, "automationId");
    if (!automationId) return null;
    return { kind: "automation", automationId, title };
  }

  return null;
}

/** Read project folders, mentions, and hosts through their shared contracts. */
function parseLinkReference(label: string, href: string): ReferenceToken | null {
  const folder = projectFolderPath(href);
  if (folder) return { kind: "file", path: folder, name: hostPathBaseName(folder) || folder, projectFolder: true };
  if (href.startsWith("host:")) {
    const host = parseHostHref(href, label);
    return host ? { kind: "host", ...host } : null;
  }
  if (!href.startsWith("person:")) return parseCustomReference(label, href);
  const mention = parsePersonMentionHref(href, label);
  return mention ? { kind: "person", ...mention } : null;
}

function overlaps(
  ranges: readonly ReferenceTokenRange[],
  from: number,
  to: number,
): boolean {
  return ranges.some((range) => from < range.to && to > range.from);
}

/** The `@path` text for a file, quoted when the path holds whitespace. */
export function fileReferenceText(path: string): string {
  return /\s/.test(path) ? `@"${path}"` : `@${path}`;
}

/**
 * What a reference reads as in text: what a person copying it expects to get.
 * A file is its path; anything with a name is its name. The canonical token
 * (`serializeReferenceToken`) is what a prompt sends and what a paste back into
 * a composer restores (`data-solus-reference`).
 */
export function referenceCopyText(token: ReferenceToken): string {
  switch (token.kind) {
    case "file":
      return token.path;
    case "slash":
      return token.command;
    case "plan":
    case "work":
    case "session":
    case "task":
    case "automation":
      return token.title;
    case "pr":
      return `${prReferencePrefix(token)} ${token.title}`;
    case "person":
      return `@${token.name}`;
    case "host":
      return token.label;
    case "login":
      return `@${token.login}`;
  }
}

/** The link a linked reference opens (`task://…`), or null for a plain
 *  file mention, a command, or a login. */
export function referenceHref(token: ReferenceToken): string | null {
  return serializeReferenceToken(token).match(/\]\(([^()\s]+)\)$/)?.[1] ?? null;
}

export function serializeReferenceToken(token: ReferenceToken): string {
  switch (token.kind) {
    case "file":
      return token.projectFolder ? projectFolderMarkdown(token.path) : fileReferenceText(token.path);
    case "slash":
      return token.command;
    case "plan": {
      const params = new URLSearchParams({
        planId: token.planId,
        sessionId: token.sessionId,
        planToolUseId: token.planToolUseId,
        status: token.status,
      });
      return `[${escapeLabel(token.title)}](plan://ref?${params})`;
    }
    case "work": {
      const params = new URLSearchParams({
        workId: token.workId,
        type: token.type,
      });
      return `[${escapeLabel(token.title)}](work://ref?${params})`;
    }
    case "pr":
      return `[${prReferencePrefix(token)} ${escapeLabel(token.title)}](${pullRequestReferenceHref(token)})`;
    case "session":
      return sessionReferenceMarkdown(token);
    case "task": {
      const params = new URLSearchParams({ taskId: token.taskId });
      return `[${escapeLabel(token.title)}](task://ref?${params})`;
    }
    case "automation": {
      const params = new URLSearchParams({ automationId: token.automationId });
      return `[${escapeLabel(token.title)}](automation://ref?${params})`;
    }
    case "person":
      return personMentionMarkdown(token);
    case "host":
      return hostReferenceMarkdown(token);
    case "login":
      return `@${token.login}`;
  }
}

export function parseReferenceTokens(
  text: string,
  options: ReferenceParseOptions = {},
): ReferenceTokenRange[] {
  const ranges: ReferenceTokenRange[] = [];
  for (const match of text.matchAll(CUSTOM_REFERENCE_RE)) {
    if (match.index === undefined) continue;
    const token = parseLinkReference(match[1], match[2]);
    if (!token) continue;
    ranges.push({
      from: match.index,
      to: match.index + match[0].length,
      token,
    });
  }

  for (const match of text.matchAll(FILE_REFERENCE_RE)) {
    if (match.index === undefined) continue;
    const from = match.index + match[1].length;
    const to = match.index + match[0].length;
    if (overlaps(ranges, from, to)) continue;
    const path = match[2] ?? match[3];
    ranges.push({
      from,
      to,
      token: { kind: "file", path, name: basename(path) },
    });
  }

  const commands = new Set(
    Array.from(options.slashCommands ?? [], (command) =>
      command.startsWith("/") ? command : `/${command}`,
    ),
  );
  if (commands.size > 0) {
    for (const match of text.matchAll(SLASH_REFERENCE_RE)) {
      if (match.index === undefined || !commands.has(match[2])) continue;
      const from = match.index + match[1].length;
      const to = from + match[2].length;
      if (overlaps(ranges, from, to)) continue;
      ranges.push({
        from,
        to,
        token: { kind: "slash", command: match[2] },
      });
    }
  }

  const kinds = options.kinds;
  return ranges
    .filter((range) => !kinds || kinds.has(range.token.kind))
    .sort((left, right) => left.from - right.from);
}

export interface TrackedReferences {
  planRefs: PlanReference[];
  workRefs: WorkReference[];
  sessionRefs: SessionReference[];
}

export function extractTrackedReferences(text: string): TrackedReferences {
  const planRefs: PlanReference[] = [];
  const workRefs: WorkReference[] = [];
  const sessionRefs: SessionReference[] = [];
  const seenPlans = new Set<string>();
  const seenWorks = new Set<string>();
  const seenSessions = new Set<string>();

  for (const { token } of parseReferenceTokens(text)) {
    if (token.kind === "plan" && !seenPlans.has(token.planId)) {
      seenPlans.add(token.planId);
      const { kind: _, ...reference } = token;
      planRefs.push(reference);
    } else if (token.kind === "work" && !seenWorks.has(token.workId)) {
      seenWorks.add(token.workId);
      const { kind: _, ...reference } = token;
      workRefs.push(reference);
    } else if (
      token.kind === "session" &&
      !seenSessions.has(token.sessionId)
    ) {
      seenSessions.add(token.sessionId);
      const { kind: _, ...reference } = token;
      sessionRefs.push(reference);
    }
  }

  return { planRefs, workRefs, sessionRefs };
}
