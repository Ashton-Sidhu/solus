import type { useGT } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { continueBlockText, stayingChangedFilesText } from "./continue-block-text";

// WHY: docs/plans/continue-on-another-host.md decision 10. A session in a shared
// checkout takes only its own paths; the host picker says how many other changed
// files stay, in the same words as desktop and web, and says nothing when none do.
// SAFETY: the stand-in fills the variables as gt does, for the English source.
const gt = ((text: string, values?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ""))) as unknown as ReturnType<typeof useGT>;

it("says how many other changed files stay here, and nothing when none do", () => {
  expect(stayingChangedFilesText(2, gt)).toBe("2 other changed files stay here.");
  expect(stayingChangedFilesText(1, gt)).toBe("1 other changed file stays here.");
  expect(stayingChangedFilesText(0, gt)).toBeNull();
});

it("names the host of a continuation that is under way", () => {
  expect(continueBlockText({ kind: "pending", host: "Studio" }, gt)).toBe("Continues on Studio after this turn");
  expect(continueBlockText({ kind: "continuing", host: "Studio" }, gt)).toBe("Continuing on Studio…");
});
