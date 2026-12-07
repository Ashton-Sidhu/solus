# Run the examples

Each example is source that the initializer copies into a new app directory. Each uses the same SDK and build as a new app. Give the initializer an unused output directory. Run `npm run check` inside it. The host builds the backend and reads `dist/app/descriptor.json`. To reproduce that build locally, run `SOLUS_APP_BUILD=host npm run bundle`. Check the descriptor's operation names, schemas, permissions and triggers before connecting live accounts.

| Example argument | Entry point | Check |
|---|---|---|
| `--example repository-browser` | Open the app page. The typed query calls GitHub as the current person. | An authorized user sees up to 30 repositories. Next requests the next page. An account without repository access has an empty result or a service error. A disconnected account must show an error and Retry. |
| `--example daily-digest` | Set Repository under Manage, bind the app's GitHub connection, then use Run now on the morning schedule. | Inspect the `collect` run and call `read` for its UTC day. A repeated start uses the same key. Replaying the completed save retains one SQLite row. A missing repository setting fails the count step with setup instructions. |
| `--example incident-inbox` | Send a signed delivery to the app's generated webhook with a unique `x-delivery-id` and an HMAC-SHA256 hex `x-signature` over the raw body. | A body such as `{"id":"INC-42","summary":"Build queue delayed"}` produces one row. Call `read` with its ID. Repeat the delivery and check the occurrence count. An invalid signature must fail before any row is saved. |
| `--example release-lookup` | Call one of the three release queries with `{"owner":"cli","repo":"cli"}`. | `publicTag` reads the public REST endpoint. `configuredTag` requires the owner and the configured token and permits a null release. `connectedTag` uses the caller's linked MCP server. An invalid upstream response must fail validation. |

For the incident example, open the page after a signed delivery. Click **Acknowledge**. The incident disappears from the pending queue. Call `acknowledge` again with the same ID and expect `false`. The separate `analyze` mutation takes an uploaded text file ID and starts a paid model call only when requested. Select the model under Manage first. A missing or oversized file fails before the model starts. Check the returned call ID in Activity.

The [release lookup source](../examples/release-lookup/index.ts) shows three credential scopes for the same question. The REST operation needs no credential. The GraphQL operation uses an owner-only app secret. The MCP operation expects a connected server with slug `github-mcp`, tool `get_latest_release`, and a result with `tag_name`. Inspect the server's published tool and input first. Set the slug and tool name to those of the actual connection. The fixed app operation stays discoverable when a caller lacks that connection. Calling it then reports the missing connection or upstream failure.

```sh
node "<skill-dir>/scripts/init-app.mjs" ./repository-browser --example repository-browser
```

A preview checks a UI with disposable state. Scheduled runs, signature verification, approval, model calls and restart recovery need the corresponding host entry point. Use a disposable app for those checks.
