import { useEffect, useState } from "react";

import { resolveHighlightLanguage } from "../../lib/highlightLanguage";
import { highlightCode, type HighlightedLines, type HighlightScheme } from "../../lib/highlights";

const MAX_HELD_HIGHLIGHTS = 8;
export const MAX_IMMEDIATE_HIGHLIGHT_CHARACTERS = 256 * 1024;

export interface SourceHighlightInput {
  readonly path: string;
  readonly contents: string;
  readonly theme: HighlightScheme;
}

export type SourceHighlight =
  | { readonly status: "highlighting"; readonly tokens: null }
  | { readonly status: "ready"; readonly tokens: HighlightedLines }
  | { readonly status: "error"; readonly tokens: null };

const HIGHLIGHTING: SourceHighlight = { status: "highlighting", tokens: null };
const FAILED: SourceHighlight = { status: "error", tokens: null };

const held: { readonly input: SourceHighlightInput; readonly highlight: SourceHighlight }[] = [];

function heldHighlight(input: SourceHighlightInput): SourceHighlight | null {
  const entry = held.find(
    (candidate) =>
      candidate.input.theme === input.theme &&
      candidate.input.path === input.path &&
      candidate.input.contents === input.contents,
  );
  return entry?.highlight ?? null;
}

export function sourceHighlight(input: SourceHighlightInput): SourceHighlight {
  const ready = heldHighlight(input);
  if (ready) return ready;
  let highlight = FAILED;
  try {
    highlight = {
      status: "ready",
      tokens: highlightCode(
        input.contents,
        resolveHighlightLanguage({ path: input.path }),
        input.theme,
      ),
    };
  } catch {}
  held.push({ input, highlight });
  if (held.length > MAX_HELD_HIGHLIGHTS) held.shift();
  return highlight;
}

export function useSourceHighlight(input: SourceHighlightInput): SourceHighlight {
  const { path, contents, theme } = input;
  const [, setHighlighted] = useState(0);
  const ready =
    contents.length <= MAX_IMMEDIATE_HIGHLIGHT_CHARACTERS
      ? sourceHighlight(input)
      : heldHighlight(input);
  const isReady = ready !== null;
  useEffect(() => {
    if (isReady) return;
    const timer = setTimeout(() => {
      sourceHighlight({ path, contents, theme });
      setHighlighted((count) => count + 1);
    }, 0);
    return () => clearTimeout(timer);
  }, [isReady, path, contents, theme]);
  return ready ?? HIGHLIGHTING;
}
