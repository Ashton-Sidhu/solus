import { describe, expect, test } from "bun:test";
import {
  extractTrackedReferences,
  parseReferenceTokens,
  referenceCopyText,
  serializeReferenceToken,
  type ReferenceToken,
} from "@solus/workspace-ui/components/editor/reference-tokens";
import { AGENT_IDS } from "@solus/contracts/types";
import { referenceTokenClassName } from "@solus/workspace-ui/components/ui/plain-text-editor/lib/reference-decorations";
import { referenceExtensions } from "@solus/workspace-ui/components/editor/referenceExtensions";

const tokens: ReferenceToken[] = [
  { kind: "file", path: "src/renderer/App.svelte", name: "App.svelte" },
  {
    kind: "plan",
    planId: "session-1:tool-1",
    sessionId: "session-1",
    planToolUseId: "tool-1",
    title: "Fix [the] input",
    status: "accepted",
  },
  {
    kind: "work",
    workId: "work-1",
    title: "Editor [notes]",
    type: "doc",
  },
  { kind: "pr", number: 42, title: "Make typing fast [again]" },
  { kind: "slash", command: "/review" },
  {
    kind: "session",
    sessionId: "session-2",
    provider: "codex",
    title: "Editor research",
    cwd: "/Users/sidhu/project with spaces",
  },
];

describe("reference token markdown", () => {
  test("a session of every agent becomes a chip", () => {
    // WHY: the chip parser kept its own list of agents, so a pasted link to an
    // Antigravity session stayed raw markdown in the input bar.
    for (const provider of AGENT_IDS) {
      const tokens = parseReferenceTokens(`[hi](session://ref?sessionId=s1&provider=${provider}&cwd=%2Frepo)`);
      expect(tokens.map((found) => found.token)).toEqual([{ kind: "session", sessionId: "s1", provider, title: "hi", cwd: "/repo" }]);
    }
  });

  test("every input reference uses the one chip shell and names its kind", () => {
    // WHY: references must not change visual language between the composer and
    // transcript. One base class carries the whole geometry; the kind class
    // carries only the hue and face, so a chip of any kind sits at the same
    // height as its neighbours.
    for (const token of tokens) {
      const className = referenceTokenClassName(token);
      expect(className.split(" ")[0]).toBe("solus-token");
      expect(className).toMatch(/\bsolus-token--(?!mono\b)[\w-]+/);
    }
    // A path and a command are mono; a title never is.
    expect(referenceTokenClassName(tokens[4])).toContain("solus-token--mono");
    for (const token of tokens.filter((token) => token.kind !== "slash")) {
      expect(referenceTokenClassName(token)).not.toContain("solus-token--mono");
    }
  });

  test("every rich href reference uses the same chip shell as the prompt editor", () => {
    // WHY: task and PR descriptions use the rich editor, but their href
    // references must not switch to a different visual language.
    for (const extension of referenceExtensions.filter(
      (candidate) => candidate.name !== "slashReference",
    )) {
      // SAFETY: this focused render fixture supplies the fields that each
      // reference renderer reads.
      const rendered = extension.config.renderHTML?.({
        node: {
          attrs: {
            path: "src/renderer/App.svelte",
            name: "App.svelte",
            planId: "plan-1",
            workId: "work-1",
            sessionId: "session-1",
            number: 42,
            title: "Reference",
            status: "pending",
          },
        },
        HTMLAttributes: {},
      } as never);

      expect(rendered?.[1]).toMatchObject({
        class: expect.stringMatching(/^solus-token solus-token--[\w-]+/),
      });
    }
  });

  test("copies a highlighted chip as what it reads as", () => {
    // WHY: an inline atom contributes nothing to ProseMirror's plain-text
    // clipboard unless its node declares renderText. Without it, highlighting
    // across a file chip and copying dropped the path from the pasted text. A
    // copy is what a person expects to read: a file's path, a plan's title.
    const chipNodes: { name: string; token: ReferenceToken }[] = [
      { name: "fileReference", token: tokens[0] },
      { name: "planReference", token: tokens[1] },
      { name: "workReference", token: tokens[2] },
      { name: "prReference", token: tokens[3] },
      { name: "slashReference", token: tokens[4] },
      { name: "sessionReference", token: tokens[5] },
    ];

    for (const { name, token } of chipNodes) {
      const extension = referenceExtensions.find(
        (candidate) => candidate.name === name,
      );
      const { kind: _kind, ...attrs } = token;
      // SAFETY: these renderers read only the node's attributes.
      const text = extension?.config.renderText?.({ node: { attrs } } as never);

      expect(text).toBe(referenceCopyText(token));
    }
  });

  test("round-trips every composer reference through one canonical format", () => {
    const source = tokens.map(serializeReferenceToken).join(" ");
    const parsed = parseReferenceTokens(source, {
      slashCommands: ["/review"],
    }).map(({ token }) => token);

    expect(parsed).toEqual(tokens);
  });

  test("only decorates slash commands from the current command set", () => {
    const source = "/review /not-installed";
    expect(
      parseReferenceTokens(source, { slashCommands: ["/review"] }).map(
        ({ token }) => token,
      ),
    ).toEqual([{ kind: "slash", command: "/review" }]);
  });

  test("decorates the full colon-qualified slash command", () => {
    // WHY: qualified review commands are one action. Leaving the suffix as
    // plain text makes the composer show one command as two unrelated parts.
    const source = "/review:branch";

    expect(
      parseReferenceTokens(source, {
        slashCommands: ["/review", "/review:branch"],
      }),
    ).toEqual([
      {
        from: 0,
        to: source.length,
        token: { kind: "slash", command: source },
      },
    ]);
  });

  test("does not mistake email addresses or ordinary links for chips", () => {
    const source =
      "sidhu@example.com [docs](https://example.com) @src/main/index.ts";
    expect(parseReferenceTokens(source)).toEqual([
      {
        from: source.indexOf("@src"),
        to: source.length,
        token: {
          kind: "file",
          path: "src/main/index.ts",
          name: "index.ts",
        },
      },
    ]);
  });

  test("keeps a file path with spaces in one chip", () => {
    // WHY: `@path` ends at whitespace, so a picked `My Notes/plan v2.md` used to
    // split into a chip for `My` and loose text. The path is quoted instead, and
    // the quoted form must read back as the same whole file.
    const token: ReferenceToken = {
      kind: "file",
      path: "/Users/sidhu/My Notes/plan v2.md",
      name: "plan v2.md",
    };
    const serialized = serializeReferenceToken(token);
    const source = `read ${serialized} and @src/App.svelte`;

    expect(serialized).toBe('@"/Users/sidhu/My Notes/plan v2.md"');
    expect(parseReferenceTokens(source)).toEqual([
      { from: 5, to: 5 + serialized.length, token },
      {
        from: source.indexOf("@src"),
        to: source.length,
        token: { kind: "file", path: "src/App.svelte", name: "App.svelte" },
      },
    ]);
    // An unclosed quote is text being typed, not a chip.
    expect(parseReferenceTokens('@"My Notes')).toEqual([]);
  });

  test("a pull request of another repository of the session names that repository and its folder", () => {
    // WHY: a codebase session lists pull requests of each member. `#12` alone
    // opened in the transcript's own project, so a pull request of another
    // member opened the wrong one, and the agent could not tell them apart.
    const other: ReferenceToken = {
      kind: "pr",
      number: 12,
      title: "Fix login",
      repo: { host: "github.com", owner: "acme", repo: "api" },
      cwd: "/code/api",
    };
    const markdown = serializeReferenceToken(other);
    expect(markdown).toBe("[api#12 Fix login](pr://ref?number=12&repo=github.com%2Facme%2Fapi&cwd=%2Fcode%2Fapi)");
    expect(parseReferenceTokens(markdown).map((found) => found.token)).toEqual([other]);
    expect(referenceCopyText(other)).toBe("api#12 Fix login");

    // A pull request of the working directory keeps the short form.
    const own: ReferenceToken = { kind: "pr", number: 12, title: "Fix login" };
    expect(serializeReferenceToken(own)).toBe("[#12 Fix login](pr://ref?number=12)");
    expect(parseReferenceTokens(serializeReferenceToken(own)).map((found) => found.token)).toEqual([own]);
  });

  test("ignores malformed Solus links instead of hiding editable source", () => {
    const malformed =
      "[Broken](plan://ref?planId=missing-required-fields) " +
      "[PR](pr://ref?number=not-a-number)";
    expect(parseReferenceTokens(malformed)).toEqual([]);
  });

  test("extracts tracked refs once per durable id", () => {
    const plan = tokens[1];
    const work = tokens[2];
    const session = tokens[5];
    const source = [
      serializeReferenceToken(plan),
      serializeReferenceToken(plan),
      serializeReferenceToken(work),
      serializeReferenceToken(session),
    ].join("\n");

    expect(extractTrackedReferences(source)).toEqual({
      planRefs: [
        {
          planId: "session-1:tool-1",
          sessionId: "session-1",
          planToolUseId: "tool-1",
          title: "Fix [the] input",
          status: "accepted",
        },
      ],
      workRefs: [
        {
          workId: "work-1",
          title: "Editor [notes]",
          type: "doc",
        },
      ],
      sessionRefs: [
        {
          sessionId: "session-2",
          provider: "codex",
          title: "Editor research",
          cwd: "/Users/sidhu/project with spaces",
        },
      ],
    });
  });
});
