# Solus Marketing Site

SvelteKit site for Solus public pages and docs.

## Structure

- `src/routes/+page.svelte` contains the enterprise homepage. It covers the agent workspace, data connections, tool access, organization policies, observability, automations, and a dedicated FAQ about self-hosting and adoption. Download links select the desktop installer for the visitor’s platform. On phones and tablets, they open the installer options below the hero actions.
- `src/routes/+layout.svelte` mounts `HomeNav` and `HomeFooter` on the homepage. The footer links to the FAQ, documentation, security, GitHub, and legal pages. Other routes use `SiteNav` and `SiteFooter`.
- `src/lib/WorkflowShowcase.svelte` switches between Agents, Secure access, and Adoption. `src/lib/Shot.svelte` loads the desktop or mobile mockup from `static/home/`. These examples use sample data. Each tour view uses the same frame size to keep the page stable when visitors change tabs. When replacing a WebP, update both image sizes in `Shot.svelte` so the page can reserve space before the file loads.
- `static/home/glass.webp` is the decorative hero background. The headline, links, and tour controls are HTML. The homepage uses the scoped palette in `src/app.css` and the Inter optical size axis for display type.
- `src/routes/docs/+page.svelte` contains the public product reference. Keep it in sync with app-facing behavior such as keybindings, tasks, automations, review companion, voice input, and settings.
- `src/routes/privacy` and `src/routes/terms` contain the legal pages.
- `static/robots.txt` and `static/sitemap.xml` describe the indexed public routes for `https://solus.sh`. Update both when adding or removing public pages.
- `src/routes/+layout.svelte` owns route-aware canonical, Open Graph URL, and Twitter URL metadata for indexed pages. Keep route URL metadata centralized there when adding public pages.
- `src/app.html` owns shared head defaults such as the fallback title, description, Open Graph image, Twitter image, structured data, fonts, and analytics. Keep absolute production URLs aligned with `https://solus.sh`.
- Page routes may set their own `<title>` and description in `<svelte:head>`. When a public page changes enough to update `sitemap.xml` `lastmod`, update any visible "Updated" or "Last updated" date on that page too.

## Development

Install dependencies from this directory:

```sh
bun install
```

Start the local dev server:

```sh
bun run dev
```

Build the site:

```sh
bun run build
```

Use `bun run build` as the standard compile check before handing off changes. Do not rely on a dev server for verification unless you are actively working on local visual QA.
