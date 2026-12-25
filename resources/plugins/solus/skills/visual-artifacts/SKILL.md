---
name: visual-artifacts
description: Read before creating or revising any chart, diagram, table, comparison, or other visual in a Solus reply or saved work. Covers design, theme tokens, HTML and React, preview, embedding, and sharing. Use create-app for persistent apps, trackers, and scheduled tools.
---

# Visual artifacts

Start with what the user must inspect, compare, change, or copy. Use normal chat for short, linear answers.

**Apps.** For an app, tracker, browser for user data, or job triggered by a schedule or webhook, follow the create-app skill instead. It provides the host backend, storage, and app UI.

## Choose the path

- **Inline HTML** is the default for a visual in a reply: a chart, a diagram, a table, a comparison, a mock-up. Write one self-contained page with an inline `<style>` and, when it needs one, an inline `<script>`. No project, no npm.
- **React** is for an interactive tool or a saved work with several controls and state, or one that needs a library from npm. Follow "React path" below.

Both paths end the same way: check the page with `render_artifact` and `preview: true`, then show it in a fence or save it as a work ("Show and save").

## Design for the question

Decide what the reader should notice in five seconds. Give that finding, relationship, or action the most visual weight. Choose the composition, type scale, spacing, colour, and interaction that make it easiest to see. A striking number, an annotated drawing, or a quiet table can each be the right focal point. Include only elements that help the reader understand or act.

Choose a form that preserves what matters in the data. For simultaneous work, aligned lanes reveal overlap that totals hide. For a lookup, a well-spaced table can beat a custom chart. Invent a visual when it makes the answer clearer. Keep the main insight visible before interaction. Use interaction to explore details or test assumptions.

Follow the user's direction. When reproducing an existing product UI, inspect its real components and tokens and scope its styles to the mock-up.

### Work within the live theme

The frame supplies these CSS variables and updates them for light and dark mode. Use them as your palette. Combine them freely with opacity, `color-mix()`, fills, strokes, and layers. Keep each colour's meaning consistent within the visual. Do not hard-code colours, redefine host tokens, or force a theme.

- Text and type use `--foreground`, `--muted-foreground`, `--font-sans`, and `--font-mono`. The base is 14px. Vary size and weight to create hierarchy. Keep labels at least 11px with readable contrast in both themes.
- Data colours span `--chart-1` through `--chart-6`. Choose the subset and order that distinguish the data. Pair colour with words, position, or shape.
- Surfaces and edges include `--background`, `--card`, `--muted`, `--secondary`, `--popover`, `--code-background`, `--border`, `--input`, and `--radius`. The card and page may share a colour.
- Controls use `--primary` with `--primary-foreground`, `--accent`, `--accent-surface`, and `--ring`. Solus UI mock-ups also have `--brand` and `--brand-foreground`. Keep hover, selection, and keyboard focus distinct.
- Use `--success`, `--info`, `--warning`, and `--destructive` for status, with matching `-foreground` tokens for text. Warnings and errors also have `-surface` tokens. Label the state explicitly.

### Keep the result usable

- Let the visual fill the available width. Keep `html`, `body`, and the outer element transparent and flush with the conversation, without horizontal padding or an enclosing card. Reflow content on narrow screens. Avoid shrinking text to fit.
- Give controls accessible names, visible focus, and keyboard and touch access. Offer an alternative to dragging. Respect reduced motion and avoid continuous decoration.
- Preserve the scale, units, and any gaps in the data. Make each exact value available with its series, category or date, and units. Where labels omit detail, reveal it on hover, keyboard focus, and touch selection. For example, a timeline can expose start, end, and duration for each run. Keep details inside the frame and include a summary or accessible data table.
- Show real entities and relationships in diagrams. Make direction, sequence, or boundaries clear where relevant. Position connectors and labels from the same geometry as their nodes. For responsive SVG, recalculate positions on resize when scaling would make labels unreadable.

## Check

Use `render_artifact` with `preview: true`. Inspect the rendered result at 736px and 1088px in both light and dark themes. Check diagrams and phone layouts at 390px too.

**Review the design.** Where does your eye land first? Can a reader see the main point in five seconds? Does the visual explain this particular subject? Look for competing emphasis, cramped labels, and repeated decoration. If a choice obscures the answer, change it and inspect the result again.

**Verify the result.** Compare values and relationships with the source. Check contrast, wrapping, clipping, connector alignment, console errors, and missing assets. Exercise applicable controls, keyboard focus, touch and hover details, reset, empty states, and boundary values. Preview again after every change. Show only the checked version, claim only checks performed, and never save duplicate works to test.

## Show and save

- **A fence** for a visual the user reads once: write the checked page in a ` ```html render artifact=<stable-name>` fence. Reuse the name to revise that visual, and emit one completed revision per name in a reply.
- **A saved work** for a visual the user will keep, revise, embed, or share: call `render_artifact` without `preview`. Its work ID is its identity. Do not also put the same HTML in a fence.

The reader sees the page as part of your reply: do not announce it or restate it. Explain the result briefly, and state limits such as sample data or inputs that reset on reload.

**Revise a saved work:** read it with `read_work` (use `list_works` if the ID is unknown) for its current content and `content_version`. Change it, then call `update_work` with the same `work_id` and that `expected_content_version`. On a conflict, read it again and apply the change to the latest content; if edits overlap in meaning, ask which to keep. Keep the existing design unless the user asks for a new one.

**Documents:** to put an interactive visual in a document, save the artifact first and put its embed token on its own line in the document. Keep live `work://embed` links and rendered fences in a document. Use image generation for raster images. Google-linked works are read-only in Solus.

**Sharing:** keep new works private unless the user asks to share. Agent tools cannot make a share link: tell the user to open **Share** on the saved work, choose the access, and copy the link. Do not invent a URL, and do not confuse sharing with `publish_work`, which publishes to Google Docs or Confluence.

## React path

Resolve this skill's directory from the path used to load it. Node.js 22 or later and npm are required. Scripts install only in the new artifact directory.

1. **Initialize** in a new directory outside the app source, unless the user asked to keep the source in the project. The initializer refuses to replace a directory. It creates React, TypeScript, Tailwind v4, pinned dependencies, a theme-aware starter, and the bundling script.

   ```sh
   node "<skill-dir>/scripts/init-artifact.mjs" "<new-artifact-directory>"
   ```

2. **Develop** in `src/App.tsx`, sibling components, and `src/styles.css`. Set a meaningful title in `index.html`, and keep its mount and two artifact markers. Use React state as the one source for controls, preview, and copy-back output. Add only the dependencies the task needs, and bundle them; do not load a UI kit from a CDN. Read [implementation guidance](references/implementation.md) for assets, data safety, state, and bundle limits.
3. **Compile** inside the artifact directory with `npm run bundle`. It typechecks, compiles Tailwind, bundles with esbuild, inlines CSS and local assets, and writes `bundle.html`. It rejects separate chunks, external dependencies, and payloads over 8 MiB. A failed build keeps the last good bundle: do not deliver that stale file.
4. **Check and show** the bundle with `render_artifact` and `html_path` set to `bundle.html`. Do not read the bundle into your output. To revise, compile again and call `update_work` with the new `bundle.html`.

For tools with controls and selectable output, optional starting points include [design playground](templates/design-playground.md), [data explorer](templates/data-explorer.md), [concept map](templates/concept-map.md), [document critique](templates/document-critique.md), [diff review](templates/diff-review.md), or [code map](templates/code-map.md). Include reset and useful presets. Derive the preview and the output from the same state. Copy-back output must be a complete instruction or object, in a visible read-only `<textarea>` or selectable `<pre>`; a clipboard button needs a failure state.

Source directories are build inputs. The saved HTML is the deliverable; do not promise that the source stays available.

## Sandbox contract

- One complete HTML document: no raw JSX, TypeScript, unresolved imports, local paths, or development URLs.
- The frame has an opaque origin: no workspace DOM, files, cookies, `localStorage`, or host API. Page state resets on reload. An app's UI is the one exception (the create-app skill).
- Inline scripts and styles work. Ordinary renders can load absolute HTTPS resources, but isolated review renders can block all network access. A fetch needs CORS support for an opaque origin. Prefer data inlined at build time; live data needs loading, error, source, and refresh states. Do not show a snapshot as live.
- Never embed credentials or send private data to external services.
- The host measures the content height. Use normal flow, not `100vh`, fixed page shells, or resize loops. Use bounded overflow only for wide content such as a table.
- Controls and copy-back text cannot run agent commands, change project files, or save state. When the user needs persistence, files, a database, or live data, build an app.
