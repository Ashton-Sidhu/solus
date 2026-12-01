import { execFileSync } from "node:child_process";
import * as NodeFS from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import * as NodePath from "node:path";
import { compile } from "tailwindcss";
import { expect, it } from "vite-plus/test";

it("generates layout styles when automatic source detection skips the app sources", async () => {
  const require = createRequire(import.meta.url);
  const { Scanner } = createRequire(require.resolve("uniwind/package.json"))("@tailwindcss/oxide");
  const fixture = NodeFS.mkdtempSync(NodePath.join(tmpdir(), "solus-mobile-styles-"));
  try {
    execFileSync("git", ["init", "--quiet", fixture]);
    NodeFS.writeFileSync(NodePath.join(fixture, ".gitignore"), "src/\nsolus-core/\n");
    NodeFS.mkdirSync(NodePath.join(fixture, "src"));
    NodeFS.mkdirSync(NodePath.join(fixture, "solus-core"));
    NodeFS.writeFileSync(NodePath.join(fixture, "src/App.tsx"), '<View className="flex-1" />');
    NodeFS.writeFileSync(
      NodePath.join(fixture, "solus-core/Panel.tsx"),
      '<View className="items-center" />',
    );

    const stylesheet = NodeFS.readFileSync(NodePath.resolve(import.meta.dirname, "../global.css"), "utf8");
    const sources = stylesheet.match(/^@source .+$/gm) ?? [];
    const compiler = await compile([...sources, "@tailwind utilities;"].join("\n"), { base: fixture });
    const scanner = new Scanner({
      sources: [...compiler.sources, { base: fixture, pattern: "**/*", negated: false }],
    });
    const generated = compiler.build(scanner.scan());
    expect(generated).toContain(".flex-1");
    expect(generated).toContain(".items-center");
  } finally {
    NodeFS.rmSync(fixture, { recursive: true, force: true });
  }
});
