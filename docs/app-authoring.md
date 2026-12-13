# Author a Solus app

New app projects include the source of the versioned `@solus/app` SDK under `sdk/`. The host bundles it with the app revision. Export a named `app` Layer from `index.ts`. A page is optional: the author writes it under `ui/`, and a new project has none. The same operations serve the UI and agent clients. An app may run without a UI.

| Import | Purpose |
|---|---|
| `@solus/app` | Typed React client, app files, and desktop capabilities |
| `@solus/app/page` | Page hooks and Effect queries and mutations typed from the backend Layer |
| `@solus/app/effect` | Effect queries, mutations, workflows, connected tools, and validated HTTP and GraphQL calls |
| `@solus/app/backend` | App declarations, schemas, and the host call contract |
| `@solus/app/testing` | A host Layer with a chosen caller and supplied services for tests |

Start with the [authoring guide](../resources/plugins/solus/skills/create-app/SKILL.md). A new project has one query and no page. Choose the data model, and the page if the task needs one, from the user's task. See the [Effect guide](../resources/plugins/solus/skills/create-app/references/effect.md) for service composition, the [page guide](../resources/plugins/solus/skills/create-app/references/ui.md) for the build, the typed client, and when a query runs again, and the [testing guide](../resources/plugins/solus/skills/create-app/references/app-testing.md) for checks by caller and entry point.

The SDK adapts Effect programs to the existing Solus app protocol. Desktop, web, and mobile use the same deployed operations. Existing apps can keep their original SDK. The [upgrade instructions](../resources/plugins/solus/skills/create-app/references/deploy.md#an-app-from-an-older-template) cover changes to an existing app.

Build and exercise the [four complete examples](../resources/plugins/solus/skills/create-app/references/examples.md). Each documents the expected result and a failure path.

## Inspect app calls

On desktop and web, open the app and select **Manage → Activity**. The duration graph and table use the same controls as **Insights → Turns**. Select a point or a row to inspect the call. Drag across the graph to limit the time range. Clear the selected period to return to the full range.

Use the search bar to search this app’s call log. Enter text or a filter such as `caller:agent outcome:failed`, then press **Enter**. Clear the field and press **Enter** to remove the search. The bookmark menu has quick searches. Search history stays separate from Insights and clears when you leave Activity.

The table and duration graph use the newest 100 matching calls. **Show more** loads up to 500. Select **Count** to see the total calls per interval. The failure count and percentiles above the graph cover the full query. Use the table search to narrow the loaded calls only. Native mobile has no app management screen.
