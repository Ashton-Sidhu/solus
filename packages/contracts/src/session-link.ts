import { z } from "zod";
import { AGENT_IDS, agentIdSchema, type AgentId, type SessionReference } from "./types";

export interface SessionLinkParams {
  provider: AgentId;
  sessionId: string;
  serverId: string | null;
  cwd: string | null;
}

function isAgentId(value: string): value is AgentId {
  return AGENT_IDS.some((id) => id === value);
}

const SESSION_LINK_HOSTS = new Set(["open", "ref"]);

export function parseSessionHref(href: string): SessionLinkParams | null {
  try {
    const url = new URL(href);
    const provider = url.searchParams.get("provider");
    const sessionId = url.searchParams.get("sessionId");

    if (
      url.protocol !== "session:" ||
      !SESSION_LINK_HOSTS.has(url.hostname) ||
      !provider ||
      !isAgentId(provider) ||
      !sessionId
    ) {
      return null;
    }

    return {
      provider,
      sessionId,
      serverId: url.searchParams.get("serverId"),
      cwd: url.searchParams.get("cwd"),
    };
  } catch {
    return null;
  }
}

/** A session URL without a label. It ends before the punctuation or the emphasis marks of the sentence around it. */
export const SESSION_URL_SOURCE = String.raw`session:\/\/(?:open|ref)\?[\w%=&+*.~-]*[A-Za-z0-9%=&+-]`;

const UNLABELED_SESSION_URL = new RegExp(String.raw`(?<![\w%/?#=&@+-])${SESSION_URL_SOURCE}`, "g");

export function sessionUrlMatches(text: string): Array<{ index: number; url: string }> {
  return [...text.matchAll(UNLABELED_SESSION_URL)].flatMap(({ index, 0: url }) =>
    parseSessionHref(url) ? [{ index, url }] : []);
}

// `provider` comes last: a streamed URL then names no session until it is whole.
export function sessionUrl(session: { sessionId: string; provider: AgentId; cwd?: string | null; serverId?: string | null }): string {
  const params = new URLSearchParams({ sessionId: session.sessionId });
  if (session.serverId) params.set("serverId", session.serverId);
  if (session.cwd) params.set("cwd", session.cwd);
  params.set("provider", session.provider);
  return `session://open?${params}`;
}

export function sessionReferenceHref(reference: SessionReference): string {
  const params = new URLSearchParams({
    sessionId: reference.sessionId,
    provider: reference.provider,
    cwd: reference.cwd,
  });
  if (reference.serverId) params.set("serverId", reference.serverId);
  return `session://ref?${params}`;
}

export function sessionReferenceMarkdown(reference: SessionReference): string {
  const label = reference.title
    .replace(/\s+/g, " ")
    .trim()
    .replaceAll("[", "\\[")
    .replaceAll("]", "\\]");
  return `[${label}](${sessionReferenceHref(reference)})`;
}

const sessionReferenceSchema = z.object({
  sessionId: z.string().refine((id) => id.trim().length > 0),
  provider: agentIdSchema,
  title: z.string(),
  cwd: z.string(),
  serverId: z.string().optional(),
}) satisfies z.ZodType<SessionReference>;
const entriesSchema = z.array(z.unknown());

export function parseSessionReferences(json: string): SessionReference[] {
  let entries: z.infer<typeof entriesSchema>;
  try {
    const parsed = entriesSchema.safeParse(JSON.parse(json));
    if (!parsed.success) return [];
    entries = parsed.data;
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const reference = sessionReferenceSchema.safeParse(entry);
    return reference.success ? [reference.data] : [];
  });
}
