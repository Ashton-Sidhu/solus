import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compile } from 'svelte/compiler'

/**
 * Annotating a draft image is one gesture: Done keeps the marks and closes the
 * preview, and X closes it from any state. Both once took two clicks — Done
 * fell back to the preview, and X first only left drawing mode. Annotate is a
 * labelled button. The text tool types the label where the person clicked.
 */
test('draft image annotation saves and closes in one click each', async () => {
  const root = new URL('../../', import.meta.url)
  const directory = mkdtempSync(join(tmpdir(), 'solus-draft-image-preview-'))
  const client = new URL('node_modules/svelte/src/index-client.js', root).href
  function component(source: string, name: string) {
    const code = compile(source, { filename: `${name}.svelte`, generate: 'client' }).js.code
      .replaceAll(/(['"])svelte\/internal\/client\1/g, JSON.stringify(new URL('node_modules/svelte/src/internal/client/index.js', root).href))
      .replaceAll(/(['"])svelte\1/g, JSON.stringify(client))
      .replaceAll(/import ['"]svelte\/internal\/disclose-version['"];?/g, '')
    const path = join(directory, `${name}.mjs`)
    writeFileSync(path, code)
    return path
  }
  try {
    const button = component('<script>let { children, ref = $bindable(null), variant, size, type = "button", ...props } = $props();</script><button {type} bind:this={ref} {...props}>{@render children?.()}</button>', 'button')
    const toggle = component('<script>let { children, pressed = $bindable(false), size, ...props } = $props();</script><button type="button" aria-pressed={pressed} onclick={() => (pressed = !pressed)} {...props}>{@render children?.()}</button>', 'toggle')
    const icon = component('<svg></svg>', 'icon')
    const drawing = join(directory, 'drawing.mjs')
    writeFileSync(drawing, `
      export const LABEL_SIZE = 20;
      export const labelBox = (size) => ({ paddingX: size / 2, height: size * 1.6, radius: size / 3 });
      export const drawingCanvasSize = (image, natural) => natural;
      export const labelInputPlacement = (bounds, clientX, clientY) =>
        ({ left: clientX - bounds.left - 10, top: clientY - bounds.top - 16, maxWidth: 100 });
      export class DraftImageDrawing {
        hasMarks = false;
        start(event, tool) { this.tool = tool; this.hasMarks = true; }
        addLabel(point, text) {
          if (!text.trim()) return;
          this.hasMarks = true;
          document.body.dataset.label = text;
        }
        move() {}
        end() {}
        undo() { this.hasMarks = false; }
        async flatten() { return new Blob(['png']); }
      }
    `)
    const source = readFileSync(new URL('packages/workspace-ui/src/components/input/DraftImagePreview.svelte', root), 'utf8')
      .replace(/^  import .*?;\n/gm, '')
      .replace('<script lang="ts">', `<script lang="ts">
        import { tick } from 'svelte';
        import Button from ${JSON.stringify(button)};
        import Toggle from ${JSON.stringify(toggle)};
        import Icon from ${JSON.stringify(icon)};
        import { DraftImageDrawing, LABEL_SIZE, labelBox, labelInputPlacement, drawingCanvasSize } from ${JSON.stringify(drawing)};
        const ArrowUpRight = Icon, Type = Icon, ChevronLeft = Icon, ChevronRight = Icon, Eraser = Icon, Pencil = Icon, Undo2 = Icon, X = Icon;
      `)
    const preview = component(source, 'preview')
    const runner = join(directory, 'test.mjs')
    writeFileSync(runner, `
      import assert from 'node:assert/strict';
      import { JSDOM } from ${JSON.stringify(new URL('node_modules/jsdom/lib/api.js', root).href)};
      const dom = new JSDOM('<!doctype html><body></body>');
      for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'HTMLButtonElement', 'Text', 'Comment', 'Event', 'CustomEvent', 'KeyboardEvent', 'HTMLMediaElement', 'HTMLImageElement', 'HTMLCanvasElement', 'Blob', 'getComputedStyle']) globalThis[key] = dom.window[key];
      dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
      dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
      const { mount, unmount, flushSync, tick } = await import(${JSON.stringify(client)});
      const { default: Preview } = await import(${JSON.stringify(preview)});
      const settle = async () => { for (let i = 0; i < 4; i++) { await tick(); flushSync(); } };
      const byLabel = (label) => document.querySelector('[aria-label="' + label + '"]');
      const byText = (text) => [...document.querySelectorAll('button')].find((el) => el.textContent.trim().startsWith(text));
      const loadImage = () => document.querySelector('img').dispatchEvent(new Event('load'));
      const draw = (clientX = 10, clientY = 25) => document.querySelector('canvas[aria-label]').dispatchEvent(
        new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX, clientY }),
      );
      const press = (element, key) => element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

      async function open(props) {
        const calls = { saves: 0, closes: 0 };
        const app = mount(Preview, { target: document.body, props: {
          src: 'data:image/png;base64,', label: 'shot.png',
          onClose: () => calls.closes++,
          onSave: async (render) => { await render(); calls.saves++; },
          ...props,
        } });
        flushSync(); loadImage(); await settle();
        return { app, calls };
      }

      // Annotate is a labelled button; Done saves and closes in one click.
      {
        const { app, calls } = await open({});
        assert.ok(byText('Annotate'), 'the preview offers a labelled Annotate button');
        byText('Annotate').click(); await settle();
        draw(); await settle();
        byText('Done').click(); await settle();
        assert.deepEqual(calls, { saves: 1, closes: 1 }, 'one click on Done saves and closes');
        await unmount(app);
      }

      // X closes from drawing mode in one click, and saves nothing.
      {
        const { app, calls } = await open({});
        byText('Annotate').click(); await settle();
        draw(); await settle();
        byLabel('Close image preview').click(); await settle();
        assert.deepEqual(calls, { saves: 0, closes: 1 }, 'one click on X closes');
        await unmount(app);
      }

      // Cancel leaves drawing mode and stays on the image.
      {
        const { app, calls } = await open({});
        byText('Annotate').click(); await settle();
        byText('Cancel').click(); await settle();
        assert.equal(byText('Done'), undefined);
        assert.ok(byText('Annotate'));
        assert.deepEqual(calls, { saves: 0, closes: 0 });
        await unmount(app);
      }

      // The label input owns tool keys, Enter commits the label, and Escape cancels a pending label.
      {
        const { app, calls } = await open({});
        byText('Annotate').click(); await settle();
        press(document.querySelector('dialog'), 't'); await settle();
        draw(); await settle();
        const labelInput = byLabel('Image label');
        assert.equal(document.activeElement, labelInput);
        press(labelInput, 'a'); await settle();
        assert.equal(byLabel('Text (T)').getAttribute('aria-pressed'), 'true');
        press(labelInput, 'Enter'); await settle();
        assert.equal(calls.saves, 0);
        press(labelInput, 'Escape'); await settle();
        assert.equal(byLabel('Image label'), null);
        assert.equal(calls.closes, 0);
        document.querySelector('canvas[aria-label]').getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 300 });
        draw(160, 120); await settle();
        const input = byLabel('Image label');
        // The label input opens where the person clicked, not at a fixed place under the image.
        assert.equal(input.form.style.left, '50px');
        assert.equal(input.form.style.top, '54px');
        // The same click's mousedown must not take focus from the input.
        const mousedown = new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
        document.querySelector('canvas[aria-label]').dispatchEvent(mousedown);
        assert.ok(mousedown.defaultPrevented, 'mousedown on the canvas keeps focus in the label input');
        input.value = 'Check this';
        input.dispatchEvent(new Event('input', { bubbles: true })); await settle();
        input.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
        assert.equal(document.body.dataset.label, 'Check this');
        byText('Done').click(); await settle();
        assert.deepEqual(calls, { saves: 1, closes: 1 });
        await unmount(app);
      }

      // A read-only composer has no annotation.
      {
        const { app } = await open({ onSave: undefined });
        assert.equal(byText('Annotate'), undefined);
        assert.equal(byText('Done'), undefined);
        await unmount(app);
      }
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
}, 60_000)
