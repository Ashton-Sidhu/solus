# Preview, deploy, and repair

Run `npm run check` in the app project. Use a focused check for app logic, data changes, or service response parsing when those affect the outcome. Run `npm run bundle` if you need to diagnose the local UI bundle. The host builds the saved source itself.

## Preview

`preview_app` builds the project folder on the host, opens the UI in a window 800px tall, at the width you ask for (1100px by default), answers its calls, and takes a picture of the window. `route` opens one page. Nothing is saved or deployed, and it needs no approval.

- A build error comes back with the end of the build log: a type error, an import that does not resolve, a native add-on, an `icon.svg` that is not a plain SVG (the error says what to remove), or a `ui/menubar.html` without its `ui/src/menubar.tsx` (or the other way). Fix it and preview again.
- Operations run for real, against a new, empty database with the project's migrations. So the first picture shows the state of a first open. Sample rows that a migration adds are there; the user's own data is not. To see the app with real data, deploy; from your next turn each operation is a tool you can call.
- A preview is a picture of one route. It does not click or type. Give each state that matters a route (a page, a tab, an open detail view) so that you can check it, and say which behavior you did not check.
- Preview has no secrets or app files, and refuses workflows, app file writes, and model calls with an error.
- Declared integrations (`integrations` and `appIntegrations`) allow authenticated read-only calls in preview using the caller's own connection: `GET` and `HEAD` requests on built-in connections (`github`, `atlassian`), and MCP tools annotated `readOnlyHint: true` (and not `destructiveHint: true`). Mutating integration calls and undeclared integrations are refused with an error. Check writes, secrets, workflows, and background callers on the active app.
- `storage` works in memory.

## Save and deploy

Use `save_app` with the project path to create a source revision. Use `deploy_app` with its slug to build and run that revision. Use the returned revision explicitly if other sessions could save the app before you deploy. A failed build keeps the previous version active. App data stays with the app across deployments. See [migrations](data.md#migrations) before changing the schema.

A project folder names its app and the revision it came from in `.solus/app.json`. `checkout_app` and `save_app` write that file. When another session saves the app after your checkout, `save_app` refuses the stale save. Check out the latest source in a new folder and apply your change to it.

## Delete an app

When the user asks to delete a Solus app, find its slug with `list_apps` and call `delete_app`. Deletion removes the app's versions, data, files, secrets, schedules, webhooks, and any published copy. It also removes the project folder of the app on this host: the folder of its first save. A folder that `checkout_app` wrote stays. This cannot be undone.

## Publish

`publish_app` runs a copy of the active version in a container of its own, with an address that other people open in a browser. Use it when the user wants to give the app to people who do not have Solus, or to keep it on while their computer is off. The app in Solus does not change, and a later `deploy_app` does not reach the copy: publish again to send a new version.

- The copy has its own data. What is in the app in Solus is not there.
- It is private by default: the receipt has a link, and only a person with the link opens it. Give the user the link as it is. `access: "public"` answers each person, and `role: "viewer"` lets a visitor run queries only.
- A publish keeps what the copy has. To send a new version, call `publish_app` with the app only: the access and the role stay.
- On a first publish, `platform` and `host` say where the copy runs: Docker on this host (the default), Docker on another host of the user (`host` is its name or id), or `"solus-cloud"`. A copy stays in its place: to put it in another place, unpublish it and publish again, and tell the user that the data of the copy does not go with it.
- `export_app` writes the build context of a Docker image with the active version in it, for a platform of the user's own. That image has no Solus: `appIntegrations` and signals do not work in it.
- A visitor is no person of Solus. `host.caller` has `role` (`editor` or `viewer`) and no `user`, and only an `appIntegrations` connection works ([access](access.md)). Check `host.caller.role` before an operation that only the owner may run: in Solus the owner's role is `owner`.
- `access: "people"` opens the copy only to the people, teams, and organization that the user names on the Manage page, in the Deployment section. Each one signs in to Solus, and then `host.caller.user` is `{ id, name }`. You cannot name them: tell the user to do it there.
- A model call works in a copy for each caller, and it spends the user's model account. Check `host.caller.role`, or count the calls, in a mutation that starts one in an app that is public.
- A webhook of the app has a second URL for the copy, with the same signing secret. The user copies it from the Deployment section.
- A public app has no user accounts and no rate limit from Solus. Build what the app needs into the app.
- `unpublish_app` removes the copy with its data. Ask the user first.

## Verify the active app

Check the deploy receipt for the active version and required setup. Verify the behavior from the entry point the user will use. Choose checks that fit the task:

- **App window.** Open the active app with the intended signed-in account when interactive verification is available and permitted. Check that it shows the expected data and that the action works. A connector call made outside the app proves service access only.
- **Agent tool.** From the next turn, the active operations are discoverable as `<slug>__<operation>`. Check the input schema and call a representative safe operation. Use `list_apps` to check the active version and operation names.
- **Background work.** Check schedules, webhooks, workflows, and signals on Manage. For an authorized test, verify the actual delivery, call, or run and its result. For workflow runs or signal actions, use `inspect_app` to see the recorded outcome. A manual UI call uses a different caller from a scheduled or webhook call.

If setup or access prevents a live check, report which path you tested and what remains. Give the user the next setup action, such as setting a secret in Manage or registering a webhook with its provider. Name one thing to ask their agent to do with the app. The Manage switch above the app opens its settings, calls, runs, and versions.

## Repair an app

`inspect_app` reads what the host kept, so do not guess:

- `view: "overview"`: the state, the instructions, what needs the user, and the calls of the last 24 hours with their times.
- `view: "calls"` with `outcome: "failed"`, then `view: "call"` with the `id`: the call's input, its log lines, its trace (each request, each integration tool, the SQL, each step), and the stack of its error.
- `view: "runs"` and `view: "run"`: the workflow runs and the state, the attempts, and the error of each step.
- `view: "signals"`: the signals, their actions, and how each action ended.
- `view: "build"`: the build log of a version.

Then `checkout_app`, fix the cause, `preview_app`, `save_app`, `deploy_app`, and read the call log again.

A deploy does not switch in-progress or sleeping workflow runs to the new version (each stays pinned to the version that started it), and it does not start a failed workflow run again. When `deploy_app` lists runs that failed on an older version, start each one that the new version fixes with `retry_app_run` (which moves the run onto the current active version), then read it with `inspect_app` (`view: "run"`). Tell the user the app is fixed only after the run succeeds. Do not retry a run that the fix does not touch.

## An app from an older template

Solus runs existing builds with their original protocol. To adopt the current SDK, initialize a new project in a scratch folder, copy its `sdk/` into the app, and copy the `@solus/app` local dependency and pinned peer versions from the new manifest. Remove the old `@solus/app` and `@solus/app/backend` path aliases so imports resolve through the package. Run `npm install` and `npm run check`. Older protocols used `host.files` as a folder path; the current SDK exposes `host.files.dir`.

Convert one operation at a time. Keep published names, input and output shapes, migrations, and durable step names stable. Compare the generated descriptor before deployment. Check an existing caller against the new active revision.

For the named Layer format, copy the new SDK and package dependencies first. Move the declaration to `index.ts`, export `app = App.layer({ … })`, and remove the old entry only after every operation is ported. The bundler selects an existing default-export `app.ts` or `app.js` first. Update the project's `.artifact/bundle-artifact.mjs` from the new initializer as well as its TypeScript include paths. Move a page into `ui/index.html` and `ui/src/` together. Replace its type import and client with the ones in the [page guide](ui.md). Use a host with support for the named Layer entry before deploying it.
