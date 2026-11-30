import { describe, expect, test } from "bun:test";
import { DIFFS_THEME_CSS } from "@solus/workspace-ui/lib/diffTheme";

describe("files and code editor theme tokens", () => {
  test("overrides Pierre's hardcoded editor caret with the native OS accent colour", () => {
    expect(DIFFS_THEME_CSS).toContain("--diffs-bg-caret-override: AccentColor !important;");
    expect(DIFFS_THEME_CSS).toContain("--diffs-bg-caret: AccentColor !important;");
    expect(DIFFS_THEME_CSS).toContain("--diffs-editor-selection-bg: var(--solus-diff-selection-bg) !important;");
  });

  test("keeps the active editor line number neutral instead of Pierre's default modified blue", () => {
    expect(DIFFS_THEME_CSS).toContain(
      "[data-column-number][data-editor-active-line]:not([data-selected-line])",
    );
  });
});
