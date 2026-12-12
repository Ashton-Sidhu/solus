# Who sees which turn in Insights

Insights shows turns: one prompt and everything an agent did for it. This document says who sees which turn. One rule decides it in each place that stores turns. Every read in that place goes through the rule: the turn list, the summary with its graph and its filter choices, the Tools and Cost views, and the trace of one turn. So a list and a trace cannot disagree.

## The owner of a turn

The owner of a turn is the person who ran it. The turn's spans record that person as `user_id`. A turn with no person is the host's own work, for example a session that the host found on its disk.

## Signed out: This machine

Signed out, Insights has one scope, **This machine**: the metrics of the Run on host. On a personal host, its user owns every record, so that person sees every turn of the host. This is the same as before organizations.

The host rule is `visibleInsights(actor)` in `packages/server/src/data/insights/visibility.ts`. It is `visibleTo(actor, 'insight')` in `packages/server/src/admission/access.ts`:

- A person sees the turns that they ran.
- A host administrator sees every turn in their scope, the host's own work included. The owner of a personal host is its administrator. On a cloud machine, an owner or an admin of its organization is.

The SQL console reads all of `metrics.db`, so only a host administrator can use it (`metricsRunSql` needs `host.admin`).

The Solus API stores the turns of organization sessions too, and it uses the same rule (`GET /v1/insights`). There, an owner or an admin of the organization sees every turn of the organization. A member sees the turns that they ran. The setting for teams (below) is only in Solus Cloud: a host and the Solus API do not read it.

So an owner and an admin see the same turns on a cloud machine, in the Solus API, and in Solus Cloud.

## Signed in: each organization

Signed in, the scope switch also shows each organization that the person belongs to. In an organization's scope, Insights reads the organization's turns from Solus Cloud. Solus Cloud decides which turns the person sees. The client shows the answer and does not filter it again.

| Person | Sees |
| --- | --- |
| Organization owner | Every turn of the organization, in every team, and the turns with no person |
| Organization admin | The same as an owner |
| Member, setting "Members see their own turns" | The turns that they ran, on every machine of the organization |
| Member, setting "Members also see their teams' turns" | Their own turns, and the turns of each person who is in one of their teams in this organization |
| Not a member | Nothing. Solus Cloud answers 404, as for an organization that does not exist |

The roles are the organization roles in Solus Cloud: owner, admin, and member. Teams are the organization's teams in Solus Cloud. A team of another organization gives nothing here.

The rule is `visibleInsights(reader)` in Solus Cloud (`src/lib/server/observability.ts`). It reads the caller's role, their team memberships, and the organization setting. These routes use it:

- `GET /v1/organizations/:organizationId/insights/turns`: one page of turns.
- `GET /v1/organizations/:organizationId/insights/summary`: the totals, the chart, and the Member and Host filter choices. A filter lists only the members and hosts of turns that the caller can see.
- `GET /v1/organizations/:organizationId/insights/turns/:turnId`: one turn and its spans. A turn that the caller cannot see answers 404 (`turn_not_found`), as a turn that does not exist. It does not answer 403, because 403 would tell the caller that the turn exists.

## The organization setting

**Insights visibility** is an organization setting in Solus Cloud. It has two values:

- **Members see their own turns** (`own`). This is the default.
- **Members also see their teams' turns** (`teams`).

The setting does not change what owners and admins see.

Only an owner or an admin can change the setting. Change it in Settings → Organization in Solus, or on the Settings page of the organization in the Solus console. Both use `PATCH /v1/organizations/:organizationId` with `insightsVisibility`. Solus Cloud checks the role at each change and writes an audit row (`insights_visibility_changed`).

## Clients

- Desktop and web show both scopes on the Insights page.
- The mobile app has no Insights screen. Signed in, Settings → Solus account & sync has an Insights row for each organization. The row opens the web Insights page in that organization's scope.
- The old Solus console page, `/organizations/<id>/observability`, goes to the web Insights page in that organization's scope.
