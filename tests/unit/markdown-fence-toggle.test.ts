import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compile } from 'svelte/compiler'

const root = new URL('../../', import.meta.url)
const client = new URL('node_modules/svelte/src/index-client.js', root).href
const internal = new URL('node_modules/svelte/src/internal/client/index.js', root).href
const conversation = new URL('packages/workspace-ui/src/components/conversation/', root)

function component(directory: string, source: string, name: string): string {
  const path = join(directory, `${name}.mjs`)
  const code = compile(source, { filename: `${name}.svelte`, generate: 'client', dev: false, runes: true }).js.code
    .replaceAll(/(['"])svelte\/internal\/client\1/g, JSON.stringify(internal))
    .replaceAll(/(['"])svelte\1/g, JSON.stringify(client))
    .replaceAll(/import ['"]svelte\/internal\/disclose-version['"];?/g, '')
  writeFileSync(path, code)
  return path
}

/** The real fence renderer over the real code block. The preview chunk is a
 *  stub that shows the text it was given; its renderer has its own test. */
function fenceComponent(directory: string): string {
  const stub = component(directory, '<span></span>', 'stub')
  const preview = component(directory, '<script>let { text } = $props();</script><div data-preview>{text}</div>', 'preview')
  const codeBlock = component(directory, readFileSync(new URL('packages/workspace-ui/src/components/ui/CodeBlock.svelte', root), 'utf8')
    .replace(/^  import .*?;\n/gm, '')
    .replace('<script lang="ts">', `<script lang="ts">
      import { untrack } from 'svelte';
      import Stub from ${JSON.stringify(stub)};
      const CopyIcon = Stub, CheckIcon = Stub, FileIcon = Stub;
      const codeLanguageFileName = () => '';
      // No highlighter: the block shows its plain lines, as before a grammar loads.
      const syntaxThemes = { light: null, dark: null };
      const loadCodeHighlighter = async () => null, highlightAfterPaint = () => {};
      const plainCodeLines = (code) => code.split('\\n');
    `), 'code-block')
  const fence = readFileSync(new URL('FencedBlock.svelte', conversation), 'utf8')
    .replace(/^  import .*?;\n/gm, '')
    .replace('import("./MarkdownFencePreview.svelte")', `import(${JSON.stringify(preview)})`)
    .replace('<script lang="ts">', `<script lang="ts">
      import { fenceIsSettled, fenceLanguage, fenceRenderMode, isHtmlFence } from ${JSON.stringify(new URL('lib/html-block.ts', conversation).pathname)};
      import { isMermaidFence, mermaidRenderMode } from ${JSON.stringify(new URL('packages/document-model/src/fences.ts', root).pathname)};
      import { isMarkdownFence } from ${JSON.stringify(new URL('lib/markdown-fence.ts', conversation).pathname)};
      import CodeBlock from ${JSON.stringify(codeBlock)};
      import Stub from ${JSON.stringify(stub)};
      const CodeIcon = Stub, EyeIcon = Stub, PlayIcon = Stub, SandboxFrame = Stub, HtmlBlock = Stub, ConversationArtifact = Stub, MermaidBlock = Stub;
      const INLINE_REVIEW_FENCE = 'solus-review', parseInlineReviewGuide = () => null, getTurnDiffReader = () => null;
      const getArtifactRevisions = () => null, getArtifactMessage = () => null, fenceArtifactIdentity = () => '';
      const preloadMermaid = () => {};
    `)
  return component(directory, fence, 'fence')
}

test('a settled Markdown fence switches between its source and its preview, and copies the source', async () => {
  // WHY: the reader previews a Markdown fence in place. While the fence streams
  // it stays source, the block does not mount again when it settles, and Copy
  // always gives the Markdown the agent wrote, whichever view is on screen.
  const directory = mkdtempSync(join(tmpdir(), 'solus-markdown-fence-'))
  try {
    const fence = fenceComponent(directory)
    const fixture = component(directory, `<script>
      import FencedBlock from ${JSON.stringify(fence)};
      let { text, lang } = $props();
      let settled = $state(false);
    </script>
    <button data-settle onclick={() => settled = true}>Settle</button>
    <section data-fence><FencedBlock {text} {lang} raw={'\`\`\`' + lang + '\\n' + text + (settled ? '\`\`\`\\n' : '')} /></section>
    <section data-plain><FencedBlock {text} lang="text" raw={'\`\`\`text\\n' + text + '\`\`\`\\n'} /></section>`, 'fixture')
    const runner = join(directory, 'run.ts')
    writeFileSync(runner, `
      import assert from 'node:assert/strict';
      import { JSDOM } from ${JSON.stringify(new URL('node_modules/jsdom/lib/api.js', root).href)};
      const dom = new JSDOM('<!doctype html><body></body>');
      for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Text', 'Comment', 'Event']) globalThis[key] = dom.window[key];
      globalThis.ResizeObserver = class { observe() {} disconnect() {} };
      const copies = [];
      Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (value) => { copies.push(value); } } }, configurable: true });
      const { mount, unmount, flushSync, tick } = await import(${JSON.stringify(client)});
      const { default: Fixture } = await import(${JSON.stringify(fixture)});
      const source = '# Release notes\\n\\nThis is **ready**.';
      const app = mount(Fixture, { target: document.body, props: { text: source + '\\n', lang: 'md' } });
      flushSync();
      const block = document.querySelector('[data-fence]');
      const toggle = () => block.querySelector('[data-testid="markdown-fence-preview"]');
      const code = block.querySelector('pre');
      assert.equal(toggle(), null, 'a streaming fence has no preview');
      assert.equal(document.querySelector('[data-plain] [data-testid="markdown-fence-preview"]'), null, 'a text fence has no preview');

      document.querySelector('[data-settle]').click();
      flushSync();
      assert.equal(toggle()?.textContent.trim(), 'Preview');
      assert.equal(block.querySelector('pre'), code, 'the block keeps its DOM when the fence settles');

      toggle().click();
      flushSync();
      // The preview is its own chunk; wait for it to load.
      for (let attempt = 0; attempt < 50 && !block.querySelector('[data-preview]'); attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        flushSync();
      }
      assert.equal(block.querySelector('pre'), null);
      assert.equal(block.querySelector('[data-preview]')?.textContent, source + '\\n');
      assert.equal(toggle().textContent.trim(), 'Source');

      block.querySelector('[title="Copy code"]').click();
      await tick();
      assert.deepEqual(copies, [source]);

      toggle().click();
      flushSync();
      assert.equal(block.querySelector('[data-preview]'), null);
      assert.ok(block.querySelector('pre'));
      assert.equal(toggle().textContent.trim(), 'Preview');
      await unmount(app);
      dom.window.close();
    `)
    const child = Bun.spawn([process.execPath, runner], { stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ])
    expect({ exitCode, stdout, stderr }).toEqual({ exitCode: 0, stdout: '', stderr: '' })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}, 30_000)
