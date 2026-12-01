# Insights

Insights shows the turns that your agents ran: what each turn cost, how long it took, and what happened in it. Insights has two scopes.

- **This machine.** The turns in the metrics of the Run on host. You can ask questions in words or in SQL, and you can save questions.
- **Organization.** The turns of all members of an organization, from all hosts that send Insights to Solus Cloud. Only an owner of the organization can see this scope.

## Change the scope

On the This machine page, use the scope menu at the top, next to **Reset**. The menu shows **This machine** and one entry for each organization that you own. If you own no organization, the menu does not show.

In the organization scope, use the **Scope** list at the left. In a narrow pane, the list is a menu next to "Insights · Organization".

Settings → Organization → **Insights** also opens the organization scope. Only owners see this button.

A link to the organization scope has this form:

```text
/insights/org/<organization id>
/insights/org/<organization id>/<host id>/<trace id>
```

The second form opens the trace page of one turn. The old Solus console link, `/organizations/<organization id>/observability`, goes to the first form.

## Organization scope

The page shows these items, from top to bottom:

1. **Search prompts** and the time range. The default range is the last 7 days.
2. Filters: **All members**, **All hosts**, **Any status**, and **All models**. Each filter shows the choices that have turns in the time range.
3. Figures: turns, cost, the percentage of failed turns, median duration, and the number of members and hosts.
4. Turns per day. For a range of 2 days or less, the chart shows turns per hour. The failed part of each bar is red. The last bar is today, or this hour.
5. The turns, newest first, 50 on each page: status, start time, prompt, member, host, model, duration, and cost. In a narrow pane, the table hides the model column, then the host column.

A failed turn is a turn that ended with an error or that was interrupted.

### A turn

Click a turn to open it at the right side of the page.

- **Transcript** shows the prompt and the reply. If the reply has an HTML page, the page shows in the reply, with **Download**. **Where the time went** shows the time of the model and of the slowest tools.
- **Trace** shows the spans of the turn on one time axis.
- **Open trace** opens the trace page of the turn.

The trace page shows the member, host, model, duration, cost, and tokens of the turn, and the spans on one time axis. Click a span to see its detail: its start and end, duration, exit code, working folder, and command. **Copy trace ID** copies the trace ID. **Transcript** opens the transcript.

Push Esc to go back one step: close the turn, then go from the trace page to the list, then close Insights.

### What stays on This machine

The question box, SQL, and saved questions use the metrics of one machine. The organization scope uses fixed queries that Solus Cloud runs.

### When the page cannot show turns

| Message | Cause | What to do |
| --- | --- | --- |
| Sign in to Solus Cloud to see your organization's Insights. | You are not signed in. | Sign in. |
| Only an owner of this organization can see its Insights. | You are a member but not an owner, or you are not in the organization. | Ask an owner. |
| Solus Cloud did not answer. | The client cannot reach Solus Cloud. | Push **Try again**. The page keeps the last turns that it read. |
| No member sent Insights in this window. | No turns in the time range. | Select a longer range. |

## Clients

Desktop and web show the organization scope. The mobile app has no Insights screen.

## API

The organization scope reads three routes on Solus Cloud (`packages/contracts/src/organization-insights.ts`). Each route is `GET` and is for owners only. A member who is not an owner gets 403. A person who is not a member gets 404.

- `/v1/orgs/:organizationId/insights/summary`: the figures, the chart bars, and the filter choices.
- `/v1/orgs/:organizationId/insights/turns`: one page of turns, newest first.
- `/v1/orgs/:organizationId/insights/trace?hostId=…&traceId=…`: one turn and its spans.

Desktop sends the requests from the main process. Web sends them with the page's sign-in.
