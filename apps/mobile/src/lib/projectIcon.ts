import { PROJECT_ICON_LETTERS_MIN_SIZE } from "@solus/client-core/project-icon";
import { projectMark, type ProjectColor } from "@solus/contracts/project-badge";
import type { AppSymbolName } from "../components/ui/AppSymbol";

export type ProjectIconOverride =
  | { readonly kind: "lucide"; readonly name: string; readonly color: ProjectColor }
  | { readonly kind: "emoji"; readonly emoji: string }
  | { readonly kind: "monogram"; readonly text: string; readonly color: ProjectColor };

export type ProjectIconGlyph =
  | { readonly kind: "emoji"; readonly emoji: string }
  | { readonly kind: "monogram"; readonly text: string; readonly color: ProjectColor };

function projectMonogram(projectName: string): string {
  const words =
    projectName
      .normalize("NFKC")
      .trim()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const firstWord = words[0];
  if (!firstWord) return "PR";

  const glyphs = Array.from(firstWord);
  const first = glyphs[0] ?? "P";
  const second =
    glyphs.slice(1).find((glyph) => /\p{N}/u.test(glyph)) ??
    (words.length > 1 ? Array.from(words.at(-1) ?? "")[0] : glyphs.at(-1)) ??
    first;
  return Array.from(`${first}${second}`.toUpperCase()).slice(0, 2).join("");
}

export function projectAutoMonogram(projectTitle: string): ProjectIconGlyph | null {
  const mark = projectMark({ name: projectTitle });
  return mark.letters ? { kind: "monogram", text: mark.letters, color: mark.color } : null;
}

export function resolveProjectIconGlyph(
  projectIcon: ProjectIconOverride | null | undefined,
  projectTitle: string,
): ProjectIconGlyph | null {
  switch (projectIcon?.kind) {
    case "emoji":
      return { kind: "emoji", emoji: projectIcon.emoji };
    case "monogram":
      return { kind: "monogram", text: projectIcon.text, color: projectIcon.color };
    case "lucide":
      return { kind: "monogram", text: projectMonogram(projectTitle), color: projectIcon.color };
    case undefined:
      return null;
  }
}

const SYMBOL_BY_LUCIDE_NAME: Partial<Record<string, AppSymbolName>> = {
  "message-square-dashed": "text.bubble",
};

export function resolveProjectIconSymbol(
  projectIcon: ProjectIconOverride | null | undefined,
): { readonly name: AppSymbolName; readonly color: ProjectColor } | null {
  if (projectIcon?.kind !== "lucide") return null;
  const name = SYMBOL_BY_LUCIDE_NAME[projectIcon.name];
  return name ? { name, color: projectIcon.color } : null;
}

const PROJECT_ICON_TINT_CLASSES = {
  gray: "accent-gray-500",
  red: "accent-red-500",
  orange: "accent-orange-500",
  amber: "accent-amber-500",
  yellow: "accent-yellow-500",
  lime: "accent-lime-500",
  green: "accent-green-500",
  emerald: "accent-emerald-500",
  teal: "accent-teal-500",
  cyan: "accent-cyan-500",
  sky: "accent-sky-500",
  blue: "accent-blue-500",
  indigo: "accent-indigo-500",
  violet: "accent-violet-500",
  purple: "accent-purple-500",
  fuchsia: "accent-fuchsia-500",
  pink: "accent-pink-500",
  rose: "accent-rose-500",
} satisfies Record<ProjectColor, string>;

export function projectIconTintClassName(color: ProjectColor) {
  return PROJECT_ICON_TINT_CLASSES[color];
}

export function projectTileLetters(text: string, size: number): string {
  return size < PROJECT_ICON_LETTERS_MIN_SIZE ? (Array.from(text)[0] ?? "") : text;
}
