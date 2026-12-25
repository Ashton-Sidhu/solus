# Product analytics

Adapted from T3 Code's internal docs (MIT).

Solus sends product analytics to PostHog from the host and from the desktop and web clients. This is separate from [Insights](../user/insights.md), which records turns on the host for the user, and from OTLP export, which sends the same spans to a collector the user configures. Consent for one never covers another.

## Keys and consent

- **No key, no analytics.** The host reads `SOLUS_POSTHOG_KEY`, which the Electron build defines from `VITE_POSTHOG_KEY` ([`electron.vite.config.ts`](../../electron.vite.config.ts)). The web client reads `VITE_POSTHOG_KEY` or a `solus-analytics-key` meta tag. In [`release.yml`](../../.github/workflows/release.yml), only tagged macOS builds get the key, for both the app and the web bundle it serves. Nothing turns analytics off in development: a key in `.env` makes a dev app report as a real install.
- **The host and each client consent separately.** The host setting `analyticsEnabled` (on by default) gates server events and is read on every capture ([`analytics.ts`](../../packages/server/src/analytics.ts)). A client's device setting `clientAnalyticsEnabled` gates that client's events. An unset value counts as off.
- **Policy wins.** A managed policy that turns `analyticsEnabled` off overrides the host setting. A client that sees that policy never loads posthog-js, or opts out if it already has.
- **Mobile sends no product analytics.** It only edits the host setting.

## Identity

- Server events use the host ID as `distinct_id`. A client starts with a random ID kept in local storage, then identifies as the active host's ID once connected ([`analytics.ts`](../../packages/workspace-ui/src/lib/analytics.ts)). Client and server events for one host share an ID, so analytics count hosts, not people.
- No ID comes from a provider account or a Solus Cloud account. Keep it that way.
- The `app_version` super property that clients register is the connected host's version, not the client's.

## Collection boundary

- Event names and properties are typed in [`analytics-events.ts`](../../packages/contracts/src/analytics-events.ts): `SolusEventMap` for clients and `ServerEventMap` for the host. Keep properties to counts, durations, booleans, closed enums, and provider IDs. Never send prompts, paths, session IDs, or names a user chose.
- Palette command IDs pass through `sanitizeCommandId`, which drops everything after the first `:`. Dynamic commands put session IDs and setting names there.
- An event typed `{}` accepts any object, so the map does not stop a call site from adding properties. Review the call site, not only the type.
- Server events carry no client dimensions. The host does not know which client caused a run. Client events carry the `platform` and `view_mode` super properties.

## Delivery

- The host loads posthog-node on its first event and sends in small batches. Shutdown waits a bounded time for the last batch, so a dead network cannot hold the exit.
- Clients load posthog-js with autocapture, page views, and session recording off. Events tracked before `initAnalytics` runs are dropped.

## Insights and OTLP export

- The [tracer](../../packages/server/src/execution/observability/tracer.ts) writes every span to `metrics.db` on the host whatever the analytics setting. That is the user's own record behind Insights. Who can read which turns is in [Visibility of turns in Insights](insights-visibility.md).
- OTLP export is a second span sink plus metrics, sent to an endpoint from host settings ([`otel.ts`](../../packages/server/src/otel.ts)). It has no default endpoint. `OTEL_EXPORTER_OTLP_*` variables override the settings unless a policy locks them. Spans carry the user's email and project root, so the destination must stay the user's choice.
