# Insights

Insights shows the turns that your agents ran: what each turn cost, how long it took, and what happened in it. Insights has two scopes.

- **This machine.** The turns in the metrics of the Run on host. You can ask questions in words or in SQL, and you can save questions. The text-generation model in Settings → General changes a question in words into SQL.
- **Organization.** The turns of an organization that you belong to, from all hosts that send Insights to Solus Cloud. You see the turns that the organization lets you see: see [Who sees which turn in Insights](../insights-visibility.md).

## Change the scope

The scope is in the head of the page, after **Insights**: the name of this machine, or an organization. Signed in, it is a menu with this machine and one entry for each organization that you belong to. Signed out, or in no organization, it is the name of this machine only.

Settings → Organization → **Open Insights** also opens the organization scope.

A link to the organization scope has this form:

```text
/insights/org/<organization id>
/insights/org/<organization id>/<host id>/<trace id>[/<span id>]
```

The second form opens one turn, and with a span id, that span in its waterfall. The old Solus console link, `/organizations/<organization id>/observability`, goes to the first form.

## Ask a question

While Solus answers a question in words, the query bar changes to a dark bar (a light bar in dark mode). You cannot type in it. It shows your question, what Solus does now, and the time since you asked. Solus first works out where to look: it turns your question into a query. Then it looks through the time range, and the table below shows the columns of the answer. **Show the query** opens the query.

**Stop**, or Esc, ends the question on the host. The query bar comes back with your question in it, and the page shows the answer that was there before.

If a step fails, the page shows which step and why. **Ask again** repeats the question. **Write SQL instead** opens the SQL tab, with the written query if there is one.

Solus reads the metrics in a separate process, so a slow query does not stop your sessions. Solus stops a query that runs for more than 60 seconds.

## The turn list

- The **Time** column starts with the status of the turn. A running turn shows the same moving mark as a working session in the session sidebar. A failed turn shows the sidebar's error mark. An interrupted turn shows a stop mark. A turn that finished has no mark. Point to a mark to see its name.
- A running turn shows **Running** in the Duration column, and "—" for cost and tokens.
- A duration in amber is slower than 95% of the turns in the range. Point to it to see this.
- The **All hosts** filter shows when the turns ran on at least one host.

## Organization scope

The organization scope is the same page as This machine. Only the source of the turns changes:

- The query bar has the time range and **Slowest turns**, which sorts the list by duration. The default range is the last 7 days.
- The histogram of turns. Drag across it to select a part of the range.
- The turn list, with its search, status filter, sort, and pages. It also has the **All members** filter and the **Member** column, which is on in **Columns**. The filters list only the members and hosts of turns that you can see.
- Click a turn to open it beside the list, with the same detail as a turn of This machine.

The question box, SQL, saved questions, history, and the schema use the metrics of one machine, so the organization scope does not have them. A turn's session, its issue, the marks on it, and its git change stay on the host that ran it, so the organization scope does not show them.

Push Esc to go back one step: full screen to the split, the split to the list, then close Insights.

### When the page cannot show turns

| Message | Cause | What to do |
| --- | --- | --- |
| Sign in to Solus Cloud to see your organization's Insights. | You are not signed in. | Sign in. |
| You are not a member of this organization. | You left the organization, or it does not exist. | Select another scope. |
| Solus Cloud did not answer. | The client cannot reach Solus Cloud. | Push **Try again**. The page keeps the last turns that it read. |
| No turns you can see in this window. | No turns that you can see in the time range. | Select a longer range. |

## Clients

Desktop and web show both scopes. The mobile app has no Insights screen. Signed in, open Settings → Solus account & sync → **Insights** and select an organization. The web Insights page opens in that organization's scope.

## API

The organization scope reads three routes on Solus Cloud (`packages/contracts/src/organization-insights.ts`). Each route is `GET` and is for members of the organization:

- `/v1/organizations/{organizationId}/insights/summary`: the totals, the chart, and the filter choices.
- `/v1/organizations/{organizationId}/insights/turns`: one page of turns.
- `/v1/organizations/{organizationId}/insights/turns/{turnId}`: one turn and its spans.

A person who is not a member gets 404. A turn that you cannot see also gets 404. Desktop sends the requests from the main process. Web sends them with the page's sign-in.
