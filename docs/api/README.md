# Solus HTTP contracts

Use the generated [Solus API](openapi.json) and [Solus Cloud](cloud-openapi.json) documents for routes and schemas. Edit the [Solus API contract](../../packages/contracts/src/solus-api/) or the [Cloud contract](../../packages/contracts/src/cloud-api/) and run `bun run sdk:generate`. Use `bun run api:check` and `bun run sdk:check` to check the results.

The Cloud contract lives here because clients and hosts need it without depending on the Cloud repository. Solus Cloud imports the same registry to enforce access and validate requests. Keep the generated documents and SDKs in Git so mobile and Cloud builds can use them without installing the generator.

## Authorization across transports

A record operation can arrive over HTTP, through an authenticated socket, or from an agent tool running in the host process. Apply authorization in the shared operation so a different transport cannot bypass it. Derive the caller from verified credentials. An execution host acts on behalf of a specific person in one organization, even after that person closes the client.

Use the same visibility rule for lists and individual reads. Filtering after pagination can leak the existence of hidden records and leave gaps in a page. A denied read must be indistinguishable from a missing record.

The developer of an outside service reads [Outside services](outside-services.md). The decisions behind service runs are in [Service runs](../internals/service-runs.md).

For deployment, see [Run the Solus API](../operations/solus-api.md).
