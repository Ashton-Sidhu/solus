import { PROJECT_ICON_LETTERS_MIN_SIZE } from "@solus/client-core/project-icon";
import { projectMark, type ProjectColor } from "@solus/contracts/project-badge";

export type ProjectIconGlyph =
  | { readonly kind: "emoji"; readonly emoji: string }
  | { readonly kind: "monogram"; readonly text: string; readonly color: ProjectColor };

export function projectAutoMonogram(projectTitle: string): ProjectIconGlyph | null {
  const mark = projectMark({ name: projectTitle });
  return mark.letters ? { kind: "monogram", text: mark.letters, color: mark.color } : null;
}

export function projectTileLetters(text: string, size: number): string {
  return size < PROJECT_ICON_LETTERS_MIN_SIZE ? (Array.from(text)[0] ?? "") : text;
}
