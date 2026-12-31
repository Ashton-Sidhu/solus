import type { ComposerSkill } from "@solus/client-core/composer-skills";
import { exactNameMatchesFirst } from "@solus/client-core/exact-name-match";
import { fileNameQuery, nameSearchFilter } from "@solus/client-core/composer-name-search";
import { hostPathBaseName } from "@solus/contracts/host-path";
import type { GitRepositoryRow } from "@solus/client-core/git-repositories";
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
  id: string;
  title: string;
  meta: string;
  when: string;
  icon: string;
  user?: User;
  account?: CodeHostAccount;
  mono: boolean;
  monoMeta: boolean;
  token: ReferenceToken;
  directoryPath?: string;
  command?: SlashCommand;
  mcpPrompt?: McpPromptChoice;
  skillCommand?: string;
  localSkill?: ComposerSkill;
  kindNoun?: string;
  refKind?: RefKind;
  resource?: { entry: IntegrationResource | IntegrationResourceTemplate; serverSlug: string };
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
      showKind: boolean;
    }
  | {
      type: "deadEnd";
      key: string;
      title: string;
      meta: string;
      icon: string;
      action: "clear" | "back";
    };

export type SelectableRow = Extract<
  MenuRow,
  { type: "category" | "item" | "deadEnd" }
>;

export function isSelectable(row: MenuRow): row is SelectableRow {
  return row.type === "category" || row.type === "item" || row.type === "deadEnd";
}

export function inlineTitlePrefix(row: SelectableRow): string {
  if (row.type === "item" && row.item.localSkill) return ":";
  return row.type === "item" && row.item.token.kind === "slash" ? "/" : "";
}

export interface RowInput {
  trigger: Trigger;
  commands: MenuItem[];
  mcpPrompts?: MenuItem[];
  openFiles: MenuItem[];
  projects?: MenuItem[];
  worktreeFiles: MenuItem[];
  mcpResources?: MenuItem[];
  byKind: Record<RefKind, MenuItem[]>;
  linked: MenuItem[];
  linkedLabel: string;
  counts: Record<RefKind, number>;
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

function named(items: MenuItem[], query: string): MenuItem[] {
  if (!/\s/.test(query)) return items;
  const matches = nameSearchFilter(query);
  return items.filter(({ title, meta, token }) =>
    token.kind === "file" ? matches(title, token.path, `${meta}${title}`) : matches(title),
  );
}

function uniqueItemsById(items: MenuItem[]): MenuItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

export function skillRows(skills: ComposerSkill[], query: string): MenuRow[] {
  const items = skills.map((skill): MenuItem => ({
    id: skill.name,
    title: skill.name,
    meta: skill.description,
    when: "insert text",
    icon: GLYPH.file,
    mono: true,
    monoMeta: false,
    token: { kind: "slash", command: `:${skill.name}` },
    localSkill: skill,
  }));
  return rank(items, query).map(match => itemRow(match, false, "skill"));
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

export function projectMenuItem({ name, path }: Pick<GitRepositoryRow, "name" | "path">): MenuItem {
  return {
    id: `project:${path}`,
    title: name,
    meta: path,
    when: "",
    icon: GLYPH.folder,
    mono: false,
    monoMeta: true,
    token: { kind: "file", path, name: hostPathBaseName(path) || name, projectFolder: true },
  };
}

function fileRankQuery(query: string): string {
  const slash = Math.max(query.lastIndexOf("/"), query.lastIndexOf("\\"));
  return slash >= 0 ? query.slice(slash + 1) : query;
}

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

function resourceScope(query: string, resources: MenuItem[]): { slug: string; query: string } | null {
  const match = /^([a-z0-9][a-z0-9-]*):(.*)$/.exec(query);
  if (!match || !resources.some((item) => item.resource?.serverSlug === match[1])) return null;
  return { slug: match[1], query: match[2] };
}

function resourceRows(resources: MenuItem[], query: string, cap: number): MenuRow[] {
  const matches = rank(named(resources, query), query);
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
    return rows.length > 0 || /\s/.test(query) ? rows : [{
      type: "deadEnd",
      key: "no-resource",
      title: `No resource of ${scope.slug} matches ${scope.query}`,
      meta: "keep typing as plain text",
      icon: GLYPH.resource,
      action: "clear",
    }];
  }
  const rankQuery = fileRankQuery(query);
  const open = rank(named(input.openFiles, query), rankQuery);
  const worktree = rank(named(input.worktreeFiles, fileNameQuery(query)), "");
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
  const projects = projectQuery
    ? exactNameMatchesFirst(rank(named(input.projects ?? [], query), projectQuery), projectQuery, ({ item }) => [item.title, hostPathBaseName(item.meta)])
    : [];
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
      hint: formatCount(worktree.length),
    });
    rows.push(
      ...worktree.map((match) => itemRow(match, false, "worktree")),
    );
  }
  rows.push(...resourceRows(resources, query, MAX_RESOURCES));
  if (rows.length === 0 && !/\s/.test(query))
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
  const candidates = query
    ? named(input.byKind[kind.key], query)
    : input.byKind[kind.key].slice(0, MAX_DRILLED);
  const matches = rank(candidates, query);
  if (matches.length === 0) {
    if (/\s/.test(query)) return [];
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
  let matches = rank(named(allReferences(input), query), query);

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

  if (rows.length === 0 && !/\s/.test(query))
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

export function sessionPreviewFor(
  trigger: Trigger,
  row: SelectableRow | null,
): string {
  if (trigger.char !== "#" || trigger.path[0] !== "session") return "";
  if (row?.type !== "item" || row.item.refKind !== "session") return "";
  return row.item.preview ?? "";
}

export function rowMeta(item: MenuItem, showKind: boolean): string {
  if (!showKind || !item.refKind) return item.meta;
  const noun = KIND_NOUN[item.refKind];
  return item.meta ? `${noun} · ${item.meta}` : noun;
}
