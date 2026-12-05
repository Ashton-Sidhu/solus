import { z } from "zod";
import { localApi } from "@solus/client-core/local-api";
import { KEYBINDINGS, type BindingId } from "../../../lib/keybindings/manifest";
import { effectiveCombo, type BindingOverrides } from "../../../lib/keybindings/editing";
import { comboEquals, comboIsTextInput } from "../../../lib/keybindings/match";
import type { BindingDef, KeyCombo } from "../../../lib/keybindings/types";
import { routeForHref } from "../../../lib/agent-links";
import type { WorkspaceCommands } from "../../../contexts/app/surface-context.svelte";


export const artifactLinkMessageSchema = z.object({
  type: z.literal("solus-artifact-link"),
  url: z.string().max(8192).refine(isOpenableRenderUrl),
});

function isOpenableRenderUrl(url: string): boolean {
  try {
    return ["http:", "https:", "mailto:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

export function openRenderLink(url: string, workspace: Pick<WorkspaceCommands, "openRoute"> | null): void {
  const route = workspace ? routeForHref(url) : null;
  if (workspace && route) workspace.openRoute(route, { sourceUrl: url });
  else void localApi.openExternal(url);
}

export const artifactKeyMessageSchema = z.object({
  type: z.literal("solus-artifact-key"),
  code: z.string().max(64),
  key: z.string().max(64),
  metaKey: z.boolean(),
  ctrlKey: z.boolean(),
  altKey: z.boolean(),
  shiftKey: z.boolean(),
  repeat: z.boolean(),
});
export type ArtifactKeyMessage = z.infer<typeof artifactKeyMessageSchema>;

export interface RenderChord {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const RENDER_SHORTCUT_BINDINGS: ReadonlySet<BindingId> = new Set<BindingId>([
  "global.command-palette",
  "global.go-to-file",
  "global.project-search",
  "global.session-picker",
  "global.session-picker-j",
  "global.task-picker",
  "global.focus-input",
  "global.toggle-sidebar",
  "global.toggle-project-panel",
  "pane.maximize",
  "app-surface.toggle-manage",
  "global.toggle-diff-panel",
  "global.toggle-files",
  "global.toggle-workspace",
  "global.toggle-tasks",
  "global.toggle-automations",
  "global.toggle-projects",
  "global.toggle-notifications",
  "global.toggle-insights",
  "global.history-back",
  "global.history-forward",
  "global.next-tab",
  "global.prev-tab",
  "global.next-session",
  "global.prev-session",
]);

function combosOf(id: BindingId, def: BindingDef, overrides: BindingOverrides): KeyCombo[] {
  const combo = effectiveCombo(id, overrides);
  if (combo === null) return [];
  return overrides[id] === null ? [combo] : [combo, ...(def.aliases ?? [])];
}

function resolveChord(combo: KeyCombo, isMac: boolean): RenderChord {
  return {
    code: combo.code,
    metaKey: !!combo.meta || (!!combo.mod && isMac),
    ctrlKey: !!combo.ctrl || (!!combo.mod && !isMac),
    altKey: !!combo.alt,
    shiftKey: !!combo.shift,
  };
}

let cached: { overrides: BindingOverrides; isMac: boolean; chords: RenderChord[] } | null = null;

export function renderShortcutChords(overrides: BindingOverrides, isMac: boolean): RenderChord[] {
  if (cached?.overrides === overrides && cached.isMac === isMac) return cached.chords;
  const allowed: KeyCombo[] = [];
  const blocked: KeyCombo[] = [];
  for (const [id, def] of Object.entries(KEYBINDINGS) as Array<[BindingId, BindingDef]>) {
    (RENDER_SHORTCUT_BINDINGS.has(id) ? allowed : blocked).push(...combosOf(id, def, overrides));
  }
  const chords: RenderChord[] = [];
  for (const combo of allowed) {
    if (comboIsTextInput(combo) || !(combo.mod || combo.meta || combo.ctrl || combo.alt)) continue;
    if (blocked.some((other) => comboEquals(combo, other))) continue;
    const chord = resolveChord(combo, isMac);
    if (!isRenderShortcut(chords, chord)) chords.push(chord);
  }
  cached = { overrides, isMac, chords };
  return chords;
}

export function isRenderShortcut(chords: readonly RenderChord[], pressed: RenderChord): boolean {
  return chords.some(
    (chord) =>
      chord.code === pressed.code &&
      chord.metaKey === pressed.metaKey &&
      chord.ctrlKey === pressed.ctrlKey &&
      chord.altKey === pressed.altKey &&
      chord.shiftKey === pressed.shiftKey,
  );
}
