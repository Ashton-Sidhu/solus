/*
 * One popover, one row grammar. Categories and items differ only by their
 * leading glyph and trailing slot; the trailing slot carries exactly one thing
 * per row kind — a count on a category, freshness or state on an item.
 *
 * Building rows is pure: the controller collects the indexes, this decides what
 * the menu shows. Every zero-result state still produces a row, so no query,
 * however typed, can produce an empty popover.
 */
import { hostPathBaseName } from "@solus/contracts/host-path";
import type { ProjectEntry } from "@solus/contracts/types";
import type { User } from "@solus/contracts/user";
import type { IntegrationResource, IntegrationResourceTemplate } from "@solus/contracts/integration-types";
import type { SlashCommand } from "../../input/slash-commands";
import type { McpPromptChoice } from "../../input/lib/mcp-prompt-composer.svelte";
import type { ReferenceToken } from "../reference-tokens";
import type { CodeHostAccount } from "../../mentions/lib/code-host-mentions";
import { KINDS, KIND_NOUN, kindFor, GLYPH, type RefKind } from "./kinds";
import { rank, highlightParts, type Ranked, type TitlePart } from "./rank";
import type { Trigger } from "./trigger";

export interface MenuItem {
  /** Stable row identity for keying. */
  id: string;
  title: string;
  /** Ellipsised secondary text — status, path, trigger summary. */
  meta: string;
  /** Trailing slot: freshness or state. Never set alongside a count. */
  when: string;
  icon: string;
  /** A person row: their avatar stands in the glyph's place. */
  user?: User;
  /** A code-host account row: its avatar stands in the glyph's place. */
  account?: CodeHostAccount;
  /** Names you can type are mono; prose titles are not. */
  mono: boolean;
  monoMeta: boolean;
  /** What accepting this row puts in the composer. */
  token: ReferenceToken;
  /** Absolute directory used only to browse deeper with Tab. */
  directoryPath?: string;
  /** Set on `/` rows the host may need to execute rather than insert. */
  command?: SlashCommand;
  /** Set on the `/` menu's MCP rows: accepting starts the prompt or its server's sign-in. */
  mcpPrompt?: McpPromptChoice;
  /** Present for `#` rows so the metadata pass can match the noun. */
  kindNoun?: string;
  refKind?: RefKind;
  /** An MCP resource row: accepting it attaches the resource, or opens the
   *  argument form of a template, so `token` is never inserted
   *  (docs/plans/mcp-first-class.md §11.3). */
  resource?: { entry: IntegrationResource | IntegrationResourceTemplate; serverSlug: string };
  /** Extra context shown only for the selected row. Kept out of the compact
   *  result geometry so large indexes remain quick to scan. */
  preview?: string;
}

export type MenuRow =
  | { type: "label"; key: string; label: string; hint: string }
  | { type: "header"; key: string; label: string; meta: string; icon: string }
  | {
      type: "category";
      key: string;
      kind: RefKind;
      label: string;
      icon: string;
      count: string;
      parts: TitlePart[];
    }
  | {
      type: "item";
      key: string;
      item: MenuItem;
      parts: TitlePart[];
      /** Show the kind noun ahead of the metadata, in cross-kind bands. */
      showKind: boolean;
    }
  | {
      type: "deadEnd";
      key: string;
      title: string;
      meta: string;
      icon: string;
      /** What ⏎ does here: widen the search, or leave the scope. */
      action: "clear" | "back";
    };

/** Rows the caret can land on. Labels and the header row are skipped. */
export type SelectableRow = Extract<
  MenuRow,
  { type: "category" | "item" | "deadEnd" }
>;

export function isSelectable(row: MenuRow): row is SelectableRow {
  return row.type === "category" || row.type === "item" || row.type === "deadEnd";
}

/** Slash commands read as one typed token (`/clear`), not an icon and label. */
export function inlineTitlePrefix(row: SelectableRow): string {
  return row.type === "item" && row.item.token.kind === "slash" ? "/" : "";
}

export interface RowInput {
  trigger: Trigger;
  /** `/` channel. Already filtered to what this provider offers. */
  commands: MenuItem[];
  /** The `/` channel's MCP band: prompts, then the servers that need a sign-in. */
  mcpPrompts?: MenuItem[];
  /** `@` channel, split into the two bands. */
  openFiles: MenuItem[];
  projects?: MenuItem[];
  worktreeFiles: MenuItem[];
  /** Total files searchable, for the band's count hint. */
  worktreeFileCount: number | null;
  /** The caller's MCP resources, matched here; no request runs for a keystroke. */
  mcpResources?: MenuItem[];
  /** `#` channel, per category, each already in recency order. */
  byKind: Record<RefKind, MenuItem[]>;
  /** What the current conversation's task is linked to, newest link first. */
  linked: MenuItem[];
  /** That task's short name, shown as the band's hint. */
  linkedLabel: string;
  /** Workspace totals shown in the trailing slot of a category row. */
  counts: Record<RefKind, number>;
  /** Categories whose host is still reading them into its index for the first
   *  time: their count is not a total yet, so it must not read as one. */
  indexingKinds?: ReadonlySet<RefKind>;
}

function categoryCount(input: RowInput, kind: RefKind): string {
  return input.indexingKinds?.has(kind) ? "Indexing…" : formatCount(input.counts[kind]);
}

const MAX_IN_KIND = 5;
const MAX_ELSEWHERE = 3;
const MAX_BEST = 8;
const MAX_DRILLED = 8;
const MAX_RECENT = 4;
const MAX_LINKED = 5;
const MAX_RESOURCES = 5;
const MAX_PROJECTS = 5;

function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

/** "5" when everything fits, "5 of 23" when the band is capped. */
function bandHint(total: number, cap: number): string {
  return total > cap ? `${cap} of ${total}` : String(total);
}

function itemRow(
  ranked: Ranked<MenuItem>,
  showKind: boolean,
  bandKey: string,
): MenuRow {
  return {
    type: "item",
    key: `${bandKey}:${ranked.item.id}`,
    item: ranked.item,
    parts: ranked.parts,
    showKind,
  };
}

function uniqueItemsById(items: MenuItem[]): MenuItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

export function buildRows(input: RowInput): MenuRow[] {
  const { trigger } = input;
  if (trigger.char === "/") return commandRows(input);
  if (trigger.char === "@") return fileRows(input);
  if (trigger.path.length === 1) return drilledRows(input, trigger.path[0]);
  return referenceRootRows(input);
}

function commandRows(input: RowInput): MenuRow[] {
  const matches = rank(uniqueItemsById(input.commands), input.trigger.query);
  // MCP prompts come from servers, so they sit under their own label, after the commands.
  const mcp = rank(input.mcpPrompts ?? [], input.trigger.query);
  if (matches.length === 0 && mcp.length === 0)
    return [
      {
        type: "deadEnd",
        key: "no-command",
        title: `No command named ${input.trigger.query}`,
        meta: "keep typing as plain text",
        icon: GLYPH.cmd,
        action: "clear",
      },
    ];
  const rows = matches.map((match) => itemRow(match, false, "cmd"));
  if (mcp.length === 0) return rows;
  return [
    ...rows,
    { type: "label", key: "mcp", label: "MCP", hint: "" },
    ...mcp.map((match) => itemRow(match, false, "mcp")),
  ];
}

/** A file row shows its name as the title and its folder as the meta. A
 *  Windows host sends `\` separators, so the split accepts both. `label` is
 *  what the row shows when it differs from the path the mention writes:
 *  `<folder>/<path in it>` for a file in another folder of the session. */
export function fileMenuItem(path: string, isDir: boolean, directoryPath?: string, label?: string): MenuItem {
  const trimmed = (label ?? path).replace(/[\\/]$/, "");
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const name = trimmed.slice(cut + 1);
  return {
    id: `file:${path}`,
    title: isDir ? `${name}/` : name,
    meta: trimmed.slice(0, cut + 1),
    when: "",
    icon: isDir ? GLYPH.folder : GLYPH.file,
    mono: true,
    monoMeta: true,
    token: { kind: "file", path, name },
    directoryPath,
  };
}

/** A project row inserts a folder link and leaves the file search roots alone. */
export function projectMenuItem({ folderName, path }: Pick<ProjectEntry, "folderName" | "path">): MenuItem {
  return {
    id: `project:${path}`,
    title: folderName,
    meta: path,
    when: "",
    icon: GLYPH.folder,
    mono: false,
    monoMeta: true,
    token: { kind: "file", path, name: hostPathBaseName(path) || folderName, projectFolder: true },
  };
}

function fileRankQuery(query: string): string {
  const slash = Math.max(query.lastIndexOf("/"), query.lastIndexOf("\\"));
  return slash >= 0 ? query.slice(slash + 1) : query;
}

/** An MCP resource as an `@` row: its name, and its server and URI to match on. */
export function resourceMenuItem(entry: IntegrationResource, server: { name: string; slug: string }): MenuItem {
  const title = entry.title ?? entry.name;
  return {
    id: `resource:${entry.integrationId}:${entry.uri}`,
    title,
    meta: `${server.name} · ${entry.uri}`,
    when: "",
    icon: GLYPH.resource,
    mono: false,
    monoMeta: true,
    token: { kind: "file", path: entry.uri, name: title },
    resource: { entry, serverSlug: server.slug },
  };
}

/** An MCP resource template as an `@` row: accepting it opens the argument form, then attaches what the values name. */
export function resourceTemplateMenuItem(entry: IntegrationResourceTemplate, server: { name: string; slug: string }): MenuItem {
  const title = entry.title ?? entry.name;
  return {
    id: `resource-template:${entry.integrationId}:${entry.uriTemplate}`,
    title,
    meta: `${server.name} · ${entry.uriTemplate}`,
    when: "",
    icon: GLYPH.resource,
    mono: false,
    monoMeta: true,
    token: { kind: "file", path: entry.uriTemplate, name: title },
    resource: { entry, serverSlug: server.slug },
  };
}

/** `@<slug>:<query>` names one server: only its resources show. */
function resourceScope(query: string, resources: MenuItem[]): { slug: string; query: string } | null {
  const match = /^([a-z0-9][a-z0-9-]*):(.*)$/.exec(query);
  if (!match || !resources.some((item) => item.resource?.serverSlug === match[1])) return null;
  return { slug: match[1], query: match[2] };
}

function resourceRows(resources: MenuItem[], query: string, cap: number): MenuRow[] {
  const matches = rank(resources, query);
  if (matches.length === 0) return [];
  return [
    { type: "label", key: "resources", label: "MCP resources", hint: bandHint(matches.length, cap) },
    ...matches.slice(0, cap).map((match) => itemRow(match, false, "resource")),
  ];
}

function fileRows(input: RowInput): MenuRow[] {
  const { query } = input.trigger;
  const resources = input.mcpResources ?? [];
  const scope = resourceScope(query, resources);
  if (scope) {
    const scoped = resources.filter((item) => item.resource?.serverSlug === scope.slug);
    const rows = resourceRows(scoped, scope.query, MAX_DRILLED);
    return rows.length > 0 ? rows : [{
      type: "deadEnd",
      key: "no-resource",
      title: `No resource of ${scope.slug} matches ${scope.query}`,
      meta: "keep typing as plain text",
      icon: GLYPH.resource,
      action: "clear",
    }];
  }
  const rankQuery = fileRankQuery(query);
  const open = rank(input.openFiles, rankQuery);
  // searchFiles already returns the complete page in match-score order. Keep
  // that page intact: a second client-side fuzzy pass both capped the old full
  // list and discarded path matches that fff had deliberately returned.
  const worktree = rank(input.worktreeFiles, "");
  const rows: MenuRow[] = [];

  if (open.length > 0) {
    rows.push({
      type: "label",
      key: "open",
      label: "Open in this session",
      hint: "",
    });
    rows.push(...open.map((match) => itemRow(match, false, "open")));
  }
  const projectQuery = query.trim();
  const projects = projectQuery ? rank(input.projects ?? [], projectQuery) : [];
  if (projects.length > 0) {
    rows.push(
      { type: "label", key: "projects", label: "Projects", hint: bandHint(projects.length, MAX_PROJECTS) },
      ...projects.slice(0, MAX_PROJECTS).map((match) => itemRow(match, false, "projects")),
    );
  }
  if (worktree.length > 0) {
    rows.push({
      type: "label",
      key: "worktree",
      label: "Files",
      hint:
        input.worktreeFileCount === null
          ? ""
          : formatCount(input.worktreeFileCount),
    });
    rows.push(
      ...worktree.map((match) => itemRow(match, false, "worktree")),
    );
  }
  rows.push(...resourceRows(resources, query, MAX_RESOURCES));
  if (rows.length === 0)
    rows.push({
      type: "deadEnd",
      key: "no-file",
      title: query ? `No file matches ${query}` : "No files here",
      meta: "keep typing as plain text",
      icon: GLYPH.folder,
      action: "clear",
    });
  return rows;
}

function drilledRows(input: RowInput, kindKey: RefKind): MenuRow[] {
  const kind = kindFor(kindKey);
  const { query } = input.trigger;
  const rows: MenuRow[] = [
    {
      type: "header",
      key: `header:${kind.key}`,
      label: kind.label,
      meta: input.indexingKinds?.has(kind.key)
        ? `Indexing… ${formatCount(input.counts[kind.key])} so far`
        : `${formatCount(input.counts[kind.key])} in this workspace`,
      icon: kind.icon,
    },
  ];
  // An empty drill preserves the index's recency order, so do not allocate and
  // rank thousands of results that cannot enter the first visible page.
  const candidates = query
    ? input.byKind[kind.key]
    : input.byKind[kind.key].slice(0, MAX_DRILLED);
  const matches = rank(candidates, query);
  if (matches.length === 0) {
    rows.push({
      type: "deadEnd",
      key: "no-in-kind",
      title: `Nothing in ${kind.label.toLowerCase()} matches ${query}`,
      meta: "search every category",
      icon: kind.icon,
      action: "back",
    });
    return rows;
  }
  // The full category stays in the ranking input, but only a viewport-sized
  // page becomes DOM. Rendering thousands of session buttons made opening an
  // empty drill block the composer even though all but a handful were hidden
  // below the scroll fold. A narrower query can still reach every item.
  rows.push(
    ...matches
      .slice(0, MAX_DRILLED)
      .map((match) => itemRow(match, false, kind.key)),
  );
  return rows;
}

function allReferences(input: RowInput): MenuItem[] {
  return KINDS.flatMap((kind) => input.byKind[kind.key]);
}

function referenceRootRows(input: RowInput): MenuRow[] {
  const { query } = input.trigger;
  if (!query) return referenceBrowseRows(input);

  const lowered = query.toLowerCase();
  const categories = KINDS.filter(
    (kind) =>
      kind.label.toLowerCase().startsWith(lowered) ||
      kind.key.startsWith(lowered) ||
      kind.slug.startsWith(lowered),
  );
  const rows: MenuRow[] = categories.map((kind) => ({
    type: "category",
    key: `cat:${kind.key}`,
    kind: kind.key,
    label: kind.label,
    icon: kind.icon,
    count: categoryCount(input, kind.key),
    parts: highlightParts(kind.label, [
      [0, Math.min(query.length, kind.label.length)],
    ]),
  }));

  const matchedKinds = categories.map((kind) => kind.key);
  let matches = rank(allReferences(input), query);

  // Naming a category is also a way to ask for everything in it, so its members
  // join the results even when the query matches none of their own text.
  if (matchedKinds.length > 0) {
    const seen = new Set(matches.map((match) => match.item.id));
    allReferences(input).forEach((item, index) => {
      if (!item.refKind || !matchedKinds.includes(item.refKind)) return;
      if (seen.has(item.id)) return;
      matches.push({
        item,
        score: 6 + index * 0.001,
        parts: highlightParts(item.title, []),
      });
    });
    matches = matches.sort((left, right) => left.score - right.score);

    const inKind = matches.filter(
      (match) => match.item.refKind && matchedKinds.includes(match.item.refKind),
    );
    const elsewhere = matches.filter(
      (match) =>
        !match.item.refKind || !matchedKinds.includes(match.item.refKind),
    );
    if (inKind.length > 0) {
      rows.push({
        type: "label",
        key: "in-kind",
        label: `In ${categories.map((kind) => kind.label.toLowerCase()).join(" + ")}`,
        hint: bandHint(inKind.length, MAX_IN_KIND),
      });
      rows.push(
        ...inKind.slice(0, MAX_IN_KIND).map((m) => itemRow(m, true, "in")),
      );
    }
    if (elsewhere.length > 0) {
      rows.push({
        type: "label",
        key: "elsewhere",
        label: "Elsewhere",
        hint: bandHint(elsewhere.length, MAX_ELSEWHERE),
      });
      rows.push(
        ...elsewhere
          .slice(0, MAX_ELSEWHERE)
          .map((m) => itemRow(m, true, "else")),
      );
    }
  } else if (matches.length > 0) {
    rows.push({
      type: "label",
      key: "best",
      label: "Best matches",
      hint: bandHint(matches.length, MAX_BEST),
    });
    rows.push(...matches.slice(0, MAX_BEST).map((m) => itemRow(m, true, "best")));
  }

  if (rows.length === 0)
    rows.push({
      type: "deadEnd",
      key: "no-ref",
      title: `Nothing matches ${query}`,
      meta: "keep typing as plain text",
      icon: GLYPH.file,
      action: "clear",
    });
  return rows;
}

/** No query: the six categories, then what this conversation's task is linked
 *  to, then what you last touched across all of them. The categories keep the
 *  top of the menu because they are the fixed shape a user navigates by. */
function referenceBrowseRows(input: RowInput): MenuRow[] {
  const rows: MenuRow[] = KINDS.map((kind) => ({
    type: "category",
    key: `cat:${kind.key}`,
    kind: kind.key,
    label: kind.label,
    icon: kind.icon,
    count: categoryCount(input, kind.key),
    parts: [{ text: kind.label, hit: false }],
  }));

  if (input.linked.length > 0) {
    rows.push({
      type: "label",
      key: "linked",
      label: "Linked",
      // The task's name, and the cap when there is more than the band shows.
      hint:
        input.linked.length > MAX_LINKED
          ? `${input.linkedLabel} · ${bandHint(input.linked.length, MAX_LINKED)}`
          : input.linkedLabel,
    });
    rows.push(
      ...input.linked
        .slice(0, MAX_LINKED)
        .map((item) => ({
          type: "item" as const,
          key: `linked:${item.id}`,
          item,
          parts: highlightParts(item.title, []),
          showKind: true,
        })),
    );
  }

  const recent = KINDS.map((kind) => input.byKind[kind.key][0]).filter(
    (item): item is MenuItem => item !== undefined,
  );
  if (recent.length > 0) {
    rows.push({ type: "label", key: "recent", label: "Recent", hint: "" });
    rows.push(
      ...recent.slice(0, MAX_RECENT).map((item) => ({
        type: "item" as const,
        key: `recent:${item.id}`,
        item,
        parts: highlightParts(item.title, []),
        showKind: true,
      })),
    );
  }
  return rows;
}

/*
 * The grey completion drawn ahead of the caret. Offered only when the selected
 * row's title — or, for a category, its slug — starts with the query, so it
 * always equals the text pressing → produces. Category ghosts carry the
 * trailing `/` for the same reason.
 */
export function ghostFor(row: SelectableRow | null, query: string): string {
  if (!row) return "";
  if (row.type === "category") {
    const { slug } = kindFor(row.kind);
    return slug.startsWith(query.toLowerCase())
      ? `${slug.slice(query.length)}/`
      : "";
  }
  if (row.type !== "item" || !query) return "";
  const { title } = row.item;
  return title.toLowerCase().startsWith(query.toLowerCase()) &&
    title.length > query.length
    ? title.slice(query.length)
    : "";
}

/**
 * The opening prompt drawn under the list for the selected session.
 *
 * Offered only inside the sessions category, where every row is a session and
 * the block is plainly about the highlighted one. In a mixed band — browse,
 * Recent, best matches — it sits rows away from its subject and reads as a
 * stray paragraph of someone else's conversation.
 */
export function sessionPreviewFor(
  trigger: Trigger,
  row: SelectableRow | null,
): string {
  if (trigger.char !== "#" || trigger.path[0] !== "session") return "";
  if (row?.type !== "item" || row.item.refKind !== "session") return "";
  return row.item.preview ?? "";
}

/** Metadata shown on a row, prefixed with its noun in cross-kind bands. */
export function rowMeta(item: MenuItem, showKind: boolean): string {
  if (!showKind || !item.refKind) return item.meta;
  const noun = KIND_NOUN[item.refKind];
  return item.meta ? `${noun} · ${item.meta}` : noun;
}
