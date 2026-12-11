# A page

An app can have a page. The page is the files under `ui/`. The host builds them into one HTML file at each preview and each deploy. Solus shows the page in a pane on desktop and web, on the full screen on mobile, and in the app's own window in the desktop app ([desktop](desktop.md)).

The initializer makes no page. A new project has no `ui/` folder, and an app with no `ui/` folder has no page: it opens on its Manage page. When the request needs a page, write its entry:

```
ui/src/main.tsx      the entry: the build starts here, and it mounts the page
ui/src/styles.css    optional: Tailwind, and the CSS of the app
ui/index.html        optional: a shell of the app's own (see the build)
ui/menubar.html      optional: the menu-bar page of the desktop app (desktop.md)
```

The entry, from the [incident inbox](../examples/incident-inbox/ui/src/main.tsx). React needs one call that puts the page into the document, and the build supplies the document, with an element whose id is `root`:

```tsx
import { createRoot } from 'react-dom/client'
import App from './App'

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
```

The page has no backend of its own. It calls the operations that `index.ts` declares, through the host. Each call runs with the caller `{ kind: 'ui', user?, role? }`. An agent, a schedule, and a webhook call the same operations without the page, so the page is never the only way in and never the place for an access check.

Without an error boundary, an error during render leaves an empty page. Put a boundary around a part that can fail when the rest of the page must stay.

## What the build does

`preview_app` and `deploy_app` build the project on the host. The build does these steps:

- It runs `tsc --noEmit` first. A type error in the page or the backend stops the build.
- It finds the page by `ui/src/main.tsx`. A project without it builds with no page.
- It bundles `ui/src/main.tsx` and all that it imports into one script: TypeScript and JSX (React, automatic runtime), an ES2022 target, minified, with `process.env.NODE_ENV` set to `"production"`. `@/` resolves to `ui/src/`.
- It runs Tailwind v4 on `ui/src/styles.css` only, when the entry imports it (`import './styles.css'`). For Tailwind, the file starts with `@import "tailwindcss" source(".");`. Tailwind scans the source, so write complete class names, or a map from a state to complete class names. A class name that the code builds from parts gets no CSS. Other `.css` files that the source imports are added as plain CSS.
- It puts an imported image, font, or media file into the page as a data URL: `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`, `.ico`, `.woff`, `.woff2`, `.ttf`, `.otf`, `.mp3`, `.mp4`, `.webm`.
- It writes the script and the stylesheet into one HTML document. The document has the app's name as its title and one empty element, `<div id="root">`.

The build refuses these:

- An import that the bundle cannot contain: a CDN URL or a package that is not installed.
- A built page over 8 MiB.

**A shell of the app's own.** An app needs `ui/index.html` only for a different title, language, or `<meta>` tag. The build then uses that file as the document. It must have a doctype, a non-empty `<title>`, and each of `<!-- artifact:styles -->` and `<!-- artifact:script -->` one time: the build puts the styles and the script there. It must have no `<script>`, no `<link>`, and no `src` or `href` that is not a `data:` URL or a `#` fragment. A shell with no `ui/src/main.tsx` fails the build.

The page is one script, so there are no separate chunks, no worker files, and no runtime JSX compiler. The page's content policy has no `eval`.

List each package that the page imports in `package.json` with an exact version (`npm install --save-exact <name>`). A new project pins `react`, `react-dom`, `effect`, `zod`, and Tailwind. The host installs the dependencies again when the manifest changes.

**Before a preview.** Run `npm run check`. It is the same typecheck as the first build step, and it is faster than a preview. A build that fails comes back from `preview_app` with the end of the build log, which names the file. A deploy that fails leaves the active version running.

## Call the app's operations

Declare each operation once, in `index.ts`. The page imports the type of the `app` Layer and gets a client from it. TypeScript then checks each operation name, each input, and each output on the page against the backend. The import is a type, so no backend code is in the page.

The operations, from the [incident inbox backend](../examples/incident-inbox/index.ts):

```ts
queue: query({
  description: 'Read up to 50 unacknowledged incidents, oldest first.', input: z.object({}), output: z.array(Incident),
}, () => Effect.gen(function* () {
  const host = yield* Host
  return host.sql.exec<z.infer<typeof Incident>>(
    'SELECT id, summary FROM incidents WHERE acknowledged = 0 ORDER BY rowid LIMIT 50',
  ).all()
})),
acknowledge: mutation({
  description: 'Acknowledge one incident. Returns true if this call changed its state.', input: ById, output: z.boolean(),
}, ({ id }) => Effect.gen(function* () {
  const host = yield* Host
  const changed = host.sql.exec('UPDATE incidents SET acknowledged = 1 WHERE id = ? AND acknowledged = 0', id).rowsWritten > 0
  if (changed) host.signals.emit('incident.acknowledged', { id })
  return changed
})),
```

And [its page](../examples/incident-inbox/ui/src/App.tsx). It lists what the query answers, shows each state of the query, and writes through a mutation. The list reads again by itself after the write:

```tsx
import { useState } from 'react'
import { Effect } from 'effect'
import { pageClient } from '@solus/app/page'
import type { app } from '../../index'

const api = pageClient<typeof app>()

export default function IncidentInbox() {
  const queue = api.useQuery('queue', {})
  const [pending, setPending] = useState<string>()
  const [failure, setFailure] = useState('')

  async function acknowledge(id: string) {
    setPending(id)
    setFailure('')
    try {
      await Effect.runPromise(api.mutate('acknowledge', { id }))
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not acknowledge the incident.')
    } finally {
      setPending(undefined)
    }
  }

  return (
    <main>
      {queue.loading && <p role="status">Loading incidents…</p>}
      {queue.error && <p role="alert">{queue.error} <button onClick={() => queue.refresh()}>Retry</button></p>}
      {failure && <p role="alert">{failure}</p>}
      {queue.data?.length === 0 && <p>No incidents to acknowledge.</p>}
      <ul>
        {queue.data?.map(incident => (
          <li key={incident.id}>
            {incident.id}: {incident.summary}
            <button disabled={pending !== undefined} onClick={() => acknowledge(incident.id)}>
              {pending === incident.id ? 'Saving…' : 'Acknowledge'}
            </button>
          </li>
        ))}
      </ul>
    </main>
  )
}
```

The sample has the calls and the states, and no styles. Choose the page's content, structure, and appearance from the user's request.

Renaming `acknowledge` in `index.ts`, passing a number as `id`, or passing a mutation to `useQuery` fails `npm run check` in the page.

## A query: its states, and when it runs again

`api.useQuery(name, input)` answers `{ data, error, loading, refresh }`.

| State | `data` | `error` | `loading` |
|---|---|---|---|
| First load | `undefined` | `null` | `true` |
| Loaded | the output | `null` | `false` |
| Runs again, or a new input loads | the last output | as it was | `true` |
| The call failed | the last output, or `undefined` | the backend's message, a string | `false` |

- `data` stays while a later run loads. After an input change it is the output for the previous input until the new one arrives. Show it as stale with `loading`; do not replace it with a spinner.
- `data` and `error` can both be set: a refresh that fails keeps the last output. Render the error with a way to try again (`refresh()`), and keep the data on screen.
- An empty result is a state of its own. `[]` after a load says "nothing here". A failed call must not show the same text.
- Two components that call the same query with an equal input share one request.

A query runs again when one of these occurs:

| Cause | Who starts it |
|---|---|
| Its input changes | The page |
| A mutation writes a row to the app's database | This page, another open page, an agent, a schedule, a webhook, or a workflow |
| The user changes a config value on Manage | The host |
| An app file is added or removed | The page or the backend |
| The page calls `refresh()` | The page |

On each of the host's change events, every query that is on screen runs again, and so does `api.useConfig()`. Thus do not refresh by hand after a write to the database. Keep a query cheap: page a long list, and never start paid or slow work in a query.

**A change that the database cannot see.** A mutation that writes no row sends no change event. For example, it archives mail in a connected service and stores nothing. A change that another person makes in that service sends none either. After such a mutation, call `refresh()` on the queries that read the service, or record the action in a table so that the write refreshes each open page. Subscribe to the same event outside a query with `onDataChanged(listener)` from `@solus/app`; it returns the function that stops it.

Do not call `api.query` in the body of a component: it starts a new call on each render. Use `useQuery` to show data, and `api.query` in an event handler.

## A call from an event

`api.query(name, input)` and `api.mutate(name, input)` return Effects. Nothing runs until the Effect runs. At a React event, run it with `await Effect.runPromise(…)`. Inside `Effect.gen`, use `yield*` so that a failed step skips the steps after it.

- A failure is an `Error`, and its `message` is the backend's message. That message is for the person: an operation that needs a secret says which one to set on Manage. Show it as it is.
- The host refuses an input that the operation's schema does not accept, and the call fails with that message.
- While a mutation runs, disable its control and say what it does ("Saving…"). On a failure, keep what the person typed.
- Keep one failure for each action. A failed export must not hide a list that loaded.

`exportPage` in the [repository browser page](../examples/repository-browser/ui/src/App.tsx) composes two steps: it reads the current page of rows, then gives the person a file. React owns the pending state and the failure:

```tsx
async function exportPage() {
  setExporting(true)
  setExportError('')
  try {
    await Effect.runPromise(Effect.gen(function* () {
      const rows = yield* api.query('list', { page })
      yield* Effect.tryPromise({
        try: () => files.saveAs(`repositories-${page}.json`, JSON.stringify(rows, null, 2)),
        catch: cause => cause instanceof Error ? cause : new Error('The export failed.'),
      })
    }))
  } catch (error) {
    setExportError(error instanceof Error ? error.message : 'The export failed.')
  } finally {
    setExporting(false)
  }
}
```

Give `Effect.tryPromise` a `catch` when the page shows the failure. Without one, the failure is Effect's `UnknownError`, and its message is "An error occurred in Effect.tryPromise", not the cause's message. Use `Effect.mapError` to change a failure into the words of the action.

## An optimistic write

For a result on screen before the backend answers, pass `optimistic` as the third argument of `api.mutate`. The incident page can remove a row at once:

```tsx
await Effect.runPromise(api.mutate('acknowledge', { id }, {
  optimistic(cache) {
    cache.update('queue', {}, incidents => incidents?.filter(incident => incident.id !== id))
  },
}))
```

- `cache` changes the queries that are on screen: `get(name, input)`, `set(name, input, value)`, `update(name, input, updater)` for one input, and `updateAll(name, (current, input) => next)` for each input of a query, such as each page or each search. All are typed from `index.ts`.
- If the mutation fails, the page client removes the change, and the row comes back. Show the failure.
- If it succeeds, the change stays until the next run of the query answers. Then the backend's output replaces it.
- A row that the backend has not made yet has no ID. Give it a temporary one (`optimistic-${crypto.randomUUID()}`), and disable the actions that need the real ID until the query runs again.
- Make the change the same shape as the operation's output. Use an optimistic write only where a wrong guess is cheap to undo.

## What else a page can use

All are in `@solus/app`.

| Need | Call | Reference |
|---|---|---|
| A setting the user changes on Manage | `api.useConfig()`, typed from `index.ts` | [config](config.md) |
| Take a file from the person, or give one | `files.upload`, `useFiles()`, `files.url`, `files.save`, `files.saveAs` | [files](files.md) |
| Data for a page with no backend | `storage.get`, `set`, `delete`, `keys` | [data](data.md#storage) |
| Watch a model call that a mutation started | `useModelCall(id)`, `models.watch`, `models.cancel` | [models](models.md) |
| Call a connected service as the person | `tools.<slug>.<tool>(input)` | [access](access.md#integrations) |
| A menu-bar item, a shortcut, a badge | `desktop`, `useDesktopShortcut`, `useDesktopBadge` | [desktop](desktop.md) |

Give the person a file with `files.saveAs`, not `<a download>`: it is a download on a computer and the share sheet on a phone.

## The network and the content

- A page reaches only the app's own operations and the hosts in `permissions.network`, over HTTPS. For a service that does not allow cross-origin requests, or that needs a secret, call it from an operation.
- A page never reads a secret. Do not ask for one in the page; name the setting and say that it is on Manage.
- React escapes text. Do not use `dangerouslySetInnerHTML` for user data, documents, or code. Check the protocol of a link that comes from data.
- A link that starts with `#` stays in the app. Any other link opens outside it.

## The window

- On desktop and web the page has the pane it opens in. On a phone it has the screen. `100dvh` and `100vh` are that space. A pane can be 320px wide or wider than 1440px, and the person changes its width while the page is open.
- The root font size is 16px, so a `rem` size is what it says. Body text is 14px unless the page sets it.
- Solus draws a bar above the page with the app's name, the switch between the app and Manage, a menu, and close. The page does not draw a window bar.
- Manage is the page for versions, secrets, config, schedules, webhooks, signals, files, calls, and runs. App code cannot open it. Where the app needs a setting, name the setting and say that it is on Manage. Do not build a second settings screen for what Manage holds.
- Each control works with the keyboard and with touch.

To give the page the look of a Solus app, import `@solus/app/theme.css` ([the Solus app theme](design.md#the-solus-app-theme)). For the host's colors and fonts, a font of the app's own, and the app icon, see [page appearance](design.md).

## Pages

The whole UI is one built file, so an app with more than one screen keeps its pages as routes after `#`. `useRoute()` from `@solus/app/page` gives the decoded parts of the address after `#/`, and it reads them again when the address changes:

```tsx
import { useRoute } from '@solus/app/page'

export default function App() {
  const [section, id] = useRoute()
  if (section === 'incidents' && id) return <IncidentDetail id={id} />
  return <IncidentInbox />
}
```

- Keep the page in the address: `#/incidents`, `#/incidents/INC-42`. Link with `<a href="#/incidents/INC-42">`.
- To move from code, assign the fragment: `location.hash = '#/incidents/INC-42'`. Do not use `location.assign`, `location.replace`, or `history.pushState` with an address. The page runs in a frame that has no address of its own, so they fail or load something else. For the same reason a routing library needs its in-memory router (`createMemoryRouter` in React Router), not its hash router or its browser router.
- Every page handles a reload. It loads what it shows with a query by what is in the address, not from state that another page left in memory.
- Give every page a way back.
- `preview_app` takes `route`, and the `notification` of a [signal](signals.md#declare-the-notification) takes `route` too. A state that has a route is a state you can check and link to.

## Check a page

`preview_app` builds the folder and answers one picture of the page, 800px tall, with what the page logged. It takes `width` (320 to 1440, 1100 by default; about 390 for a phone), `appearance` (`light` or `dark`), and `route`. See [preview](deploy.md#preview) for all that it does and refuses.

- A preview does not click or type. It shows what one route shows on load. Give each state that matters a route.
- Operations run for real against a new, empty database with the project's migrations. The first picture is thus a first open. To see a full page, check a read through a declared integration (read-only calls work in a preview), or deploy and open the active app.
- A preview has no secrets and no app files, and it refuses workflows and model calls. The caller is `{ kind: 'ui' }` with no user.
- Check that the person finds what they asked for at a narrow width and a wide width and in both themes. Read the console lines in the answer: a page that renders with an error there is not done.
- Check the failed state and the empty state as well as the full one. Say which states and which actions you did not check: a mutation, a rollback, and a refresh from another caller need the active app.

The page's logic is the operations. Check them without the page: a [test Layer](app-testing.md) for the Effect, and the agent tool `<slug>__<operation>` on the active app.
