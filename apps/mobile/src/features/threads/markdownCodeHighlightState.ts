import { useMemo } from "react";

import { useSyntaxTheme } from "../../solus/use-syntax-theme";
import { resolveHighlightLanguage } from "../../lib/highlightLanguage";
import { highlightCode, resolveHighlightTheme, type HighlightedLines, type HighlightScheme } from "../../lib/highlights";

export function useMarkdownCodeHighlight(input: {
  readonly code: string;
  readonly enabled: boolean;
  readonly language: string | null | undefined;
  readonly theme: HighlightScheme;
}): HighlightedLines | null {
  const { code, enabled, theme } = input;
  const palette = resolveHighlightTheme(theme, useSyntaxTheme(theme));
  const language = input.language?.trim();
  return useMemo(
    () =>
      enabled && language
        ? highlightCode(code, resolveHighlightLanguage({ language }), palette)
        : null,
    [code, enabled, language, palette],
  );
}
