import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { THEME_COLOR_TOKENS, THEME_CSS_HOOKS } from "@solus/contracts/theme-css";
import type { SwatchCompletion } from "@solus/workspace-ui/components/code-editor/lib/completion-swatch";
import { themeCssCompletion } from "@solus/workspace-ui/components/settings/lib/theme-css-completion";

/**
 * Custom CSS offers only the tokens and `data-slot` selectors that theme CSS
 * may rely on, so a theme the person writes from the list keeps working after
 * an update. `|` marks the cursor.
 */
function complete(textWithCursor: string) {
  const cursor = textWithCursor.indexOf("|");
  const doc = textWithCursor.replace("|", "");
  const result = themeCssCompletion(new CompletionContext(EditorState.create({ doc }), cursor, false));
  if (!result) return null;
  return {
    replaced: doc.slice(result.from, cursor),
    labels: result.options.map((option) => option.label),
    applied: result.options.map((option) => option.apply ?? option.label),
  };
}

describe("tokens", () => {
  test("where a token is set, the list is the stable color tokens, and each says what it colors", () => {
    const offered = complete(".dark {\n  --solus-ac|\n}");
    expect(offered?.replaced).toBe("--solus-ac");
    expect(offered?.labels).toEqual(THEME_COLOR_TOKENS.map((entry) => entry.token));
    const result = themeCssCompletion(new CompletionContext(EditorState.create({ doc: "--" }), 2, false));
    expect(result?.options.find((option) => option.label === "--solus-accent")?.detail).toBe("accent: links, primary buttons, focus");
  });

  test("each token previews its own live color, and a selector previews none", () => {
    const at = (doc: string) => themeCssCompletion(new CompletionContext(EditorState.create({ doc }), doc.length, false));
    const tokens = at("--")?.options as SwatchCompletion[];
    expect(tokens.map((option) => option.swatch)).toEqual(THEME_COLOR_TOKENS.map((entry) => `var(${entry.token})`));
    expect((at("[")?.options as SwatchCompletion[]).every((option) => option.swatch === undefined)).toBe(true);
  });

  test("inside var(), the same tokens", () => {
    expect(complete("a { color: var(--solus-te|) }")?.replaced).toBe("--solus-te");
  });

  test("a property that is not a token, or a plain value, offers nothing", () => {
    expect(complete("a { color: re|d }")).toBeNull();
    expect(complete("a { col|")).toBeNull();
  });
});

describe("data-slot selectors", () => {
  test("at `[`, the whole stable selector", () => {
    const offered = complete("[us|");
    expect(offered?.replaced).toBe("[us");
    expect(offered?.labels).toContain('[data-slot="user-message"]');
    expect(offered?.labels).toHaveLength(THEME_CSS_HOOKS.length);
  });

  test("inside a quoted slot, only the name, so the quote and bracket the person typed stay", () => {
    const offered = complete('[data-slot="us|');
    expect(offered?.replaced).toBe("us");
    expect(offered?.applied).toContain("user-message");
  });

  test("after `=` with no quote, the name comes with its quotes", () => {
    const offered = complete("[data-slot=us|");
    expect(offered?.replaced).toBe("us");
    expect(offered?.applied).toContain('"user-message"');
  });

  test("a closed slot name offers nothing more", () => {
    expect(complete('[data-slot="user-message"|]')).toBeNull();
  });
});
