---
name: create-app
description: Build, change, verify, or repair a Solus app with agent tools, a UI, data, integrations, or background work. Use for tools, trackers, data browsers, and apps that run on a schedule or webhook. Create a new app project with the initializer.
---

# Build an app

An app is a small program that lives in Solus, on the user's host. It can have typed operations, its own SQLite data, and an optional page. It works when nobody looks at it: the user, their agents, a schedule, a webhook, and the app's own workflows all call the same operations.

Build whatever the user asked for, at the size they asked for. Do not reduce the request to one screen, or to what one data source offers.

| Part | Where | What it is |
|---|---|---|
| Operations | `index.ts` | Typed queries and mutations. The UI calls them, and each one is a tool for an agent. |
| Data | `migrations/*.sql` | The app's own SQLite database. |
| App files | `@solus/app`, `host.files` | Files the user gives the app in the UI, and files the backend writes. |
| Workflows | `index.ts` | Work that is longer than one call: durable steps, retries, and sleep. |
| Schedules | `index.ts` | A timer that runs a mutation with no person there. |
| Webhooks | `index.ts` | A URL another service calls; it runs a mutation. |
| Signals | `index.ts` | Typed events the app emits. A signal can declare a notification with buttons that run the app's operations. The user decides what else one does: a prompt to a session, a run of an automation. |
| Secrets | `index.ts` | Values the user gives once, such as a database URL. Only the backend reads them. |
| Config | `index.ts` | Settings the user changes on the Manage page, such as an hour or a team. The backend and the UI read them. |
| Models | `host.models` | Calls to a model that the user chooses in Config. The UI watches a call as it runs. |
| Integrations | `index.ts` | The user's connected services, by slug. |
| Page | `ui/` | An optional page that people open. A new project has none. |
| Storage | `@solus/app` | Key-value data for a UI that needs no backend. |
| Icon | `icon.svg` | The app's icon in Solus (the sidebar, its pane, the Apps tab, the command palette) and on its desktop shortcut. Without one, the app shows its first letter on a colour. |
| Menu-bar page | `ui/menubar.html`, `ui/src/menubar.tsx` | Optional: a small page in a popover under the app's menu-bar item on the desktop ([desktop.md](references/desktop.md#the-menu-bar-page)). |
| Desktop | `@solus/app` | In the app's own window of the desktop app: a menu-bar item, global shortcuts, clipboard read, system audio, a badge, and more, each with the person's permission. |

Each part is optional. A to-do list needs only a UI and `storage`. A database browser needs operations and access to its data source. A digest that posts each morning needs an operation and a schedule, and no UI. An importer needs an app file and a workflow.

## Backend and optional page

Export `const app = App.layer({ … })` from `index.ts`. Read [Effect calls and lifetimes](references/effect.md) before writing a handler. Use `operations(Layer.empty)` for host-only operations or supply the app's domain Layer. An operation receives validated input and returns an Effect. Its requirements can include `Host` and the domain services. A workflow yields `Workflow` to get its replayable steps.

A new project has no page. For one, write the entry at `ui/src/main.tsx` ([page guide](references/ui.md)), and import the Layer type with `import type { app } from '../../index'`. Use `pageClient<typeof app>()` from `@solus/app/page`. Its hooks subscribe to the host, and its imperative queries and mutations return Effects. An app with no `ui/` folder has no page.

## Choose what runs

Use an operation for work a person or agent starts. Add a schedule when time starts the work or a webhook when another service sends an event. Have the operation start a workflow when the job needs retries, a wait, or progress that survives a restart. Emit a signal when the app has something to report. Before you choose a background trigger, check [how it runs](references/triggers.md#choose-a-trigger) and [whose connection it uses](references/access.md#integrations).

## Check for an existing connection

If the app uses an external service, look for a Solus integration before you run the initializer. Confirm that an available integration can access the data the app needs, then reuse it. See [Check service access](references/access.md#check-service-access) for how to check the connection and when to use a direct API.

## Create the project

Resolve this skill's directory from the path used to load it. Node.js 22 or later and npm are required.

```sh
node "<skill-dir>/scripts/init-app.mjs" "<new-app-directory>"
```

To study a working example, add `--example repository-browser`, `--example daily-digest`, `--example incident-inbox`, or `--example release-lookup`. [Run and verify the examples](references/examples.md).

Choose a new directory outside the user's project unless they asked to keep the source there; its parent must exist. The initializer refuses to replace an existing directory, and it installs only in the new directory.

The new project has the SDK, the build, and an `index.ts` with one `status` query. It has no page. Replace the query with the operations that the request needs, and set the name in `index.ts`. If the request needs a page, write it: choose its content, layout, and appearance from the request. Take its colors, fonts, and radii from the [Solus app theme](references/design.md#the-solus-app-theme).

- Write new backends with [the Effect SDK](references/effect.md). The initializer pins Effect in the app's dependencies. The app depends on the versioned `@solus/app` package in `sdk/`. Its exports are the UI client, the backend contract, Effect services, and a test host. A saved revision includes its SDK.
- Put each operation's public input and output schemas beside the domain code. Use a type-only import of the app in the UI. Add SQL migrations when the app needs persistent records.
- For a page, read the [page guide](references/ui.md) before you write a component. It has the files and the build, a complete query and mutation, when a query runs again, failures, routes, and what a preview checks.
- Read [testing and verification](references/app-testing.md) for service substitutions, caller isolation, and active-app checks. Follow [workflow guidance](references/workflows.md) for replay and retries.

## Build, verify, and deploy

1. For a new app, check access when applicable and run the initializer. For an existing app, use its current project folder or `checkout_app` and `npm install`. Read the current source and its [SDK types](references/backend.md#check-the-contract) before changing it. For a repair, [read the failed call or run](references/deploy.md#repair-an-app) first.
2. Read only the references that apply. Make the app's operations and data model fit its callers.
3. Run `npm run check` and any focused behavior checks. For a page, use `preview_app`. A preview is one picture of one route on an empty database, and it does not click ([check a page](references/ui.md#check-a-page)). Check that the user can find the information or action they asked for at narrow and wide sizes and in both themes, and check the empty and failed states. Fix problems before you save.
4. Use `save_app` with the project path, then `deploy_app` with the app slug. Saving creates a revision. Deploying makes it active and links the app to the session. See [deployment](references/deploy.md#save-and-deploy) for version and publishing behavior.
5. [Verify the active app](references/deploy.md#verify-the-active-app) through its normal entry point when possible. Give the user the app, what it does, an example request for their agent, and any setup or behavior still to verify.

Use `preview_app` for app previews. The host builds the source it runs.

## Read only the topics you need

| Task | Reference |
|---|---|
| Use the Solus app theme or the host theme, bundle fonts, or supply an app icon | [design.md](references/design.md) |
| Write `index.ts`: the app Layer, operations, services, errors, logs, the backend's runtime | [backend.md](references/backend.md) |
| Keep data: migrations, and `storage` for a UI with no backend | [data.md](references/data.md) |
| Write a page: its files and build, queries and mutations, refresh, failures, routes, the window, the network, the preview | [ui.md](references/ui.md) |
| Take files from the user, or give the user a file | [files.md](references/files.md) |
| Choose a trigger, run on a timer, or receive a provider event | [triggers.md](references/triggers.md) |
| Report a result, notify the user, or hand work to an agent | [signals.md](references/signals.md) |
| Run a job with retries, waits, or progress that survives a restart | [workflows.md](references/workflows.md) |
| Let the user change a setting: config | [config.md](references/config.md) |
| Ask a model: a summary, a classification, an analysis | [models.md](references/models.md) |
| Use a secret, a connected service, the network, or the host's files | [access.md](references/access.md) |
| Preview, deploy, repair, or update an older app | [deploy.md](references/deploy.md) |
| Use the desktop app: a menu-bar item and its page, global shortcuts, a badge, keep on top, start at login, clipboard read, the microphone, the camera, or system audio | [desktop.md](references/desktop.md) |

## Done

Verify the user's main action from the surface that starts it. A page needs a usable result at narrow and wide sizes. A headless app needs a verified operation or trigger and a way to inspect its result. State which behavior still needs a live account or an active deployment.
