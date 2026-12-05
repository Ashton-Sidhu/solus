# Paper design system

The Paper file **Solus — Design system** holds the design reference for mocks of
desktop and web. The code is its source. Do not copy an old Paper artboard as a
reference: the shell and the components change often.

## Pages

| Page | Contents | Source |
|---|---|---|
| Current app | Screenshots of the places and Settings pages of the web client | A headless run (`.claude/skills/run-app/SKILL.md`) |
| Components | The workspace shell, a place page template, and the page parts: page header, list row, primary button, search and filter bar, empty state, choice card, settings title, and settings card | `scripts/paper-components.ts` |

Start a new mock from **Shell · place page** or **Shell · workspace** on the
Components page. Clone the page parts into it.

## Tokens

The tokens of the file come from `packages/workspace-ui/src/workspace.css`:

```bash
bun scripts/paper-tokens.ts > tokens.json
bun scripts/paper-tokens.ts --dark > tokens-dark.json
```

The script resolves each variable in a headless browser and writes the Paper
token list. It keeps:

- each colour variable that a component in `packages/workspace-ui/src/components`
  uses, and each `--color-*` variable of the Tailwind theme;
- the `--text-*` sizes and their line heights, the `--radius-*` values, and the
  font weights;
- the font families. The UI uses the system font, so Paper gets "SF Pro", and
  the code font is "JetBrains Mono".

The token names are the names in the code. A mock that uses
`var(--solus-text-tertiary)` maps to `text-(--solus-text-tertiary)` in markup.

Paper keeps one value for each token. The file holds the light values. Use the
`--dark` output for a dark mock.

## Components

Each component on the Components page comes from the running web client with
its computed styles:

```bash
PORT=<port of the headless server> bun scripts/paper-components.ts <output folder>
```

The script writes one HTML file for each part. A Paper artboard takes that HTML
as it is. A clone in Paper is a copy, so after a change to a component, take it
again from the app and replace it on the Components page.

## Rules for mocks

- Use the UI font for every name in the product: repository names, branches,
  paths, commands, and hosts. Do not use the monospace font in management
  screens. It is only for code: a diff, a file, a terminal, a code block in a
  transcript.

## Limits

- Paper loads an image from this machine only through `<img src="http://localhost:…">`,
  and only when the server sends `Access-Control-Allow-Origin: *`. Paper keeps its
  own copy of the image after it loads.
- The headless app takes its appearance from its own setting, not from the
  system colour scheme. The screenshots are light.
- The mobile app uses React Native components. It has no Components page yet.
