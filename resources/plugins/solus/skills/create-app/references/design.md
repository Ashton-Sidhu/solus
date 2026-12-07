# Page appearance

The app supplies its markup and styles in `ui/src/`. Solus supplies the window, the active color scheme, the Solus app theme, and optional workspace theme values.

## The Solus app theme

`@solus/app/theme.css` gives a page the look of a Solus app as CSS variables. It has tokens only: no reset and no classes. Import it one time in `ui/src/main.tsx`, before the stylesheet of the app:

```tsx
import '@solus/app/theme.css'
import './styles.css'
```

| Token | Use |
| --- | --- |
| `--app-background`, `--app-surface` | The page, and a card or a panel on it. |
| `--app-hover`, `--app-selected` | A row under the pointer, and the current row or tab. |
| `--app-foreground`, `--app-muted` | Body text and titles, and secondary text. |
| `--app-border`, `--app-input` | Hairlines and card edges, and the edge of a field or an outline button. |
| `--app-primary`, `--app-primary-foreground` | The main action of a view: the Solus orange, and the text on it. Use it for one control in a view. |
| `--app-accent`, `--app-ring` | A link, and the focus outline. |
| `--app-destructive`, `--app-warning`, `--app-success` | Status. Pair the color with a label or an icon. |
| `--app-gradient` | The sky gradient of the palette, for a thin strip or a band. Do not put text on it. |
| `--app-font-sans`, `--app-font-mono` | Text, and numbers, identifiers, and code. |
| `--app-radius-sm`, `--app-radius-md`, `--app-radius-lg` | 4px for a chip, 6px for a control, 10px for a card. |

Each color has a light value and a dark value, and follows the active Solus theme. Solus styles `html` and `body`, so apply `--app-background` to the root element of the app.

With Tailwind, map the tokens into the theme in `ui/src/styles.css`, then use the utilities (`bg-primary`, `text-muted`):

```css
@import "tailwindcss" source(".");
@theme inline {
  --color-primary: var(--app-primary);
  --color-primary-foreground: var(--app-primary-foreground);
  --color-muted: var(--app-muted);
}
```

## Host theme and assets

To match the workspace in place of the app theme, use the host CSS variables `--background`, `--foreground`, `--card`, `--muted`, `--muted-foreground`, `--border`, and `--font-sans`. For other app-specific colors, `light-dark()` follows the active Solus theme. Apply a custom background to the app root because Solus styles `html` and `body`.

Import a custom font or image from page source so the build includes it. For a packaged font, pin the dependency and import its stylesheet in `ui/src/main.tsx`.

## App icon

To supply an icon, place `icon.svg` beside `index.ts`. Solus uses it in the workspace and on desktop shortcuts. If omitted, Solus shows the app’s initial.

The host accepts a plain SVG up to 64 KiB with a single SVG root, the SVG namespace, and a `viewBox`. Shapes, paths, gradients, and references to IDs inside the file are supported. Scripts, event attributes, embedded images, external references, `foreignObject`, and DOCTYPE declarations fail validation.

## Verify the page

Check the requested interaction with representative data at narrow and wide widths and in both themes. Check keyboard focus, accessible control names, and any information conveyed by color. If the page uses motion, respect reduced motion. See [check a page](ui.md#check-a-page) for what a preview shows, and [testing](app-testing.md) for checks on the active app.
