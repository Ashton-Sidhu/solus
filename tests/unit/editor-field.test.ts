import { describe, expect, test } from "bun:test";
import type { StreamLanguage } from "@codemirror/language";
import { codeLanguage, type CodeLanguage } from "@solus/workspace-ui/components/code-editor/lib/code-languages";
import { headerStatus, lengthStatus, wordsLabel } from "@solus/workspace-ui/components/code-editor/lib/editor-field";

/**
 * The settings fields that hold code or long prose share one framed editor
 * (`EditorField`). Its header tells the person what is wrong before they
 * save, and its code is coloured by what each word does.
 */

/** The kind of each colored word in the text, as `kind:word`. */
function kinds(language: CodeLanguage, text: string): string[] {
  const [streamLanguage] = codeLanguage(language) as [StreamLanguage<unknown>];
  const tree = streamLanguage.parser.parse(text);
  const found: string[] = [];
  tree.iterate({
    enter(node) {
      if (node.type.isTop || node.type.name === "punctuation") return;
      found.push(`${node.type.name}:${text.slice(node.from, node.to)}`);
    },
  });
  return found;
}

describe("the length in the header", () => {
  test("shows nothing until the last tenth of the limit", () => {
    expect(lengthStatus(7199, 8000)).toBeNull();
    expect(lengthStatus(10, undefined)).toBeNull();
  });

  test("warns near the limit and is a problem past it, so the person sees it before Save fails", () => {
    expect(lengthStatus(7940, 8000)).toEqual({ tone: "warning", text: "7,940 / 8,000" });
    expect(lengthStatus(8001, 8000)).toEqual({ tone: "problem", text: "8,001 / 8,000" });
  });
});

describe("the one status the header has room for", () => {
  const ownerProblem = { tone: "problem", text: "Loads files" } as const;
  const ownerWarning = { tone: "warning", text: "Unsaved" } as const;
  const nearLimit = { tone: "warning", text: "7,940 / 8,000" } as const;
  const overLimit = { tone: "problem", text: "8,001 / 8,000" } as const;

  test("a problem always shows before a warning, from either source", () => {
    expect(headerStatus(ownerProblem, nearLimit)).toBe(ownerProblem);
    expect(headerStatus(ownerWarning, overLimit)).toBe(overLimit);
  });

  test("between two of the same tone, the owner's status shows, because the owner knows the document", () => {
    expect(headerStatus(ownerWarning, nearLimit)).toBe(ownerWarning);
    expect(headerStatus(null, nearLimit)).toBe(nearLimit);
    expect(headerStatus(null, null)).toBeNull();
  });
});

test("prose counts its words, and an empty field says nothing", () => {
  expect(wordsLabel("  ")).toBeNull();
  expect(wordsLabel("Prefer")).toBe("1 word");
  expect(wordsLabel("- Run the tests\nbefore you finish.")).toBe("7 words");
});

describe("CSS", () => {
  test("a name before a colon in a block is a property, and outside a block it is a selector", () => {
    expect(kinds("css", "a:hover { color: red; }")).toEqual(["typeName:a", "typeName:hover", "propertyName:color", "atom:red"]);
  });

  test("a Solus token is a property where it is set and where it is read", () => {
    expect(kinds("css", ".dark { --solus-accent: #7aa2f7; border-radius: var(--solus-radius-lg); }")).toEqual([
      "typeName:.dark",
      "propertyName:--solus-accent",
      "number:#7aa2f7",
      "propertyName:border-radius",
      "function:var",
      "propertyName:--solus-radius-lg",
    ]);
  });

  test("a comment that spans lines stays a comment", () => {
    expect(kinds("css", "/* one\ntwo */ .a {}")).toEqual(["comment:/* one", "comment:two */", "typeName:.a"]);
  });
});

describe("Shell", () => {
  test("the first word of a command is the command, after an assignment too", () => {
    expect(kinds("shell", "NODE_ENV=test bun install --frozen-lockfile # deps")).toEqual([
      "variableName:NODE_ENV=test",
      "function:bun",
      "atom:--frozen-lockfile",
      "comment:# deps",
    ]);
  });

  test("a keyword or a pipe starts a new command", () => {
    expect(kinds("shell", "if [ -f .env ]; then cp .env.example $HOME | tee log; fi")).toEqual([
      "keyword:if",
      "function:[",
      "atom:-f",
      "keyword:then",
      "function:cp",
      "variableName:$HOME",
      "function:tee",
      "keyword:fi",
    ]);
  });
});
