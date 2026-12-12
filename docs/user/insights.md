# Insights

Insights shows the turns that your agents ran: what each turn cost, how long it took, and what happened in it. Insights has two scopes.

- **This machine.** The turns in the metrics of the Run on host. You can ask questions in words or in SQL, and you can save questions. The text-generation model in Settings → General changes a question in words into SQL.
- **Organization.** The turns of an organization that you belong to, from all hosts that send Insights to Solus Cloud. You see the turns that the organization lets you see: see [Who sees which turn in Insights](../insights-visibility.md).

## Change the scope

The scope is at the right of the head of the page. When you belong to an organization, it is a menu with this machine and one entry for each organization. When you belong to no organization, it is the name of the machine, and it shows only if you have more than one host.

Settings → Organization → **Open Insights** also opens the organization scope.

A link to the organization scope has this form:

```text
/insights/org/<organization id>
/insights/org/<organization id>/<host id>/<trace id>[/<span id>]
```

The second form opens one turn, and with a span id, that span in its waterfall. The old Solus console link, `/organizations/<organization id>/observability`, goes to the first form.

## The three views of this machine

The tabs below **Insights** change the view: **Turns**, **Tools**, and **Cost**. The time range is at the right of the tabs, and the three views use the same one. A question that you run always shows its answer in **Turns**.

### Turns

The graph shows one dot for each turn: left to right is the start time, and the height is the duration, the cost, or the tokens. Select the height at the right of the graph. The color of a dot is the status of the turn. The dashed line shows where the highest 5% of the turns start.

- Point to a dot to read the turn, and click it to open the turn. The dot and its row in the list show together.
- Drag across the graph to zoom in on a period. The graph then fills with that period, with a finer time axis. The list, the counts, and the dashed line use only that period. Drag again to zoom in more, to a shortest period of 10 minutes.
- While a period shows, a small strip below the graph keeps the full time range. Drag a handle of the strip to change one end, or drag the window to move it. The graph follows.
- To go back to the full range, click the period beside the number of turns, or push Esc.
- With the keyboard, move the focus to the graph and push Enter to select the middle of the range. Then push Tab to go to a handle, and use the arrow keys. Shift makes a larger step.
- **Stopped** and **Failed** beside **Filter turns** show how many turns have that status. Click one to show only those turns in the graph and the list. Click it again to show all turns.

The graph draws 2,000 turns or fewer. When the range has more turns, it draws an even sample of them, and the page says how many it shows. The dashed line shows the duration, the cost, or the tokens that only 5% of the turns are above.

### Tools

The large number is the time that all tools ran. Below it are the number of calls and the tool that used the most time. The list compares the tools, the models, or the projects. Select a row to see how long its calls took, its slowest calls, and the calls that failed. The time is the time that a tool ran. It does not include the time that the model wrote the call or the time that the tool waited for your permission.

### Cost

The large number is the cost of the period at API prices. Your plans can cover part of it. When the metrics also cover all of the period before, the page compares the two.

- **Providers.** Below the number is each provider with its cost, its turns, and its share. The color of its bar is the color of its line in the graph. With one provider, this list does not show.
- **The graph** has one line for each provider. The time range sets the step: 5 minutes, an hour, a day, or a week. The last part of a line is dashed while that step is not complete. Point to the graph, or use the arrow keys, to read the cost of a step.
- **Where it went** divides the cost by model, project, or who started the turn. The bar below a name compares the rows and shows the providers.
- **Most expensive turns** lists the five turns with the highest cost. **Show all** opens **Turns** in that order.

The cache saving is an estimate.

## Open a turn

Click a turn to open it. **Turns** (or Esc) goes back to the list, and the arrows beside it open the previous and the next turn of the list. In the **⋯** menu, **Show the list beside** keeps the list at the left of the turn.

The head of the page has the first prompt, the duration, the cost, how full the context is, how much input came from the cache, and the last result of the tests or checks. "29×" means that the value is 29 times the usual value of the session. In a session with more than one turn, the small graph at the right selects another turn of the session.

- **Steps.** The lanes show the full turn: your waits, the model, subagents, and each type of tool. Drag across the lanes to show only a part of the turn. Below them is one row for each step. A turn with many steps puts files that were read or changed one after the other in one row. Use the arrow keys to move, and the search button to find a step. See [Read a turn](insights-traces.md).
- **Conversation.** The messages of the turn, as in the session.
- **Changes.** The files that the turn changed, in the diff view.

The panel at the right shows the attributes of the turn. When you select a step, it shows the step: its command or input, its result, and its times. In **Changes**, it also lists the files. The panel button hides it.

## Ask a question

While Solus answers a question in words, the query bar changes to a dark bar (a light bar in dark mode). You cannot type in it. It shows your question, what Solus does now, and the time since you asked. Solus first works out where to look: it turns your question into a query. Then it looks through the time range, and the table below shows the columns of the answer. **Show the query** opens the query.

**Stop**, or Esc, ends the question on the host. The query bar comes back with your question in it, and the page shows the answer that was there before.

If a step fails, the page shows which step and why. **Ask again** repeats the question. **Write SQL instead** opens the SQL tab, with the written query if there is one.

Solus reads the metrics in a separate process, so a slow query does not stop your sessions. Solus stops a query that runs for more than 60 seconds.

### The graph of an answer

The columns of the answer select the graph:

- **One row for each turn or event, with its start time:** the dot graph and the list.
- **A time column** (`day`, `hour`, `bucket`, and so on) **and a number:** a line graph and the table. Each group, such as a model, has its own line, with its name at the end of the line. The graph shows the six lines with the highest totals. The table has all of them.
- **Names and a number:** bars for the first 12 rows, and the table.
- **Other columns:** only the table.

If the answer has more than one number column, click the name of the column above the graph to draw a different one.

Drag across a line graph to zoom in, as on the graph of turns. The graph then shows only that period, the height changes to fit it, and the table shows only its rows. The period always starts and ends at a point of the answer. Push Esc, or click the period, to go back. A new answer starts with its full range.

## The turn list

- The **Time** column starts with the status of the turn. A running turn shows the same moving mark as a working session in the session sidebar. A failed turn shows the sidebar's error mark. A stopped turn shows a stop mark. A turn that finished has no mark. Point to a mark to see its name.
- A running turn shows **Running** in the Duration column, and "—" for cost and tokens.
- A duration in amber is slower than 95% of the turns in the range. Point to it to see this.
- The **All hosts** filter shows when the turns ran on at least one host.

## Organization scope

The organization scope is the same page as This machine. Only the source of the turns changes:

- The time range is in the head of the page. The default range is the last 7 days.
- The graph shows the number of turns in bars. Drag across it to zoom in on a period.
- The turn list, with its search, status filter, sort, and pages. It also has the **All members** filter and the **Member** column, which is on in **Columns**. The filters list only the members and hosts of turns that you can see.
- Click a turn to open it, with the same steps and attributes as a turn of This machine.

The question box, SQL, saved questions, history, the schema, **Tools**, and **Cost** use the metrics of one machine, so the organization scope does not have them. A turn's session, its issue, the marks on it, and its git change stay on the host that ran it, so the organization scope does not show them.

Push Esc to go back one step: the selected step, the turn, the selected period, then close Insights.

### When the page cannot show turns

| Message | Cause | What to do |
| --- | --- | --- |
| Sign in to Solus Cloud to see your organization's Insights. | You are not signed in. | Sign in. |
| You are not a member of this organization. | You left the organization, or it does not exist. | Select another scope. |
| Solus Cloud did not answer. | The client cannot reach Solus Cloud. | Push **Try again**. The page keeps the last turns that it read. |
| You can see no turns in this period. | No turns that you can see in the time range. | Select a longer range. |

## Clients

Desktop and web show both scopes. The mobile app has no Insights screen. Signed in, open Settings → Solus account & sync → **Insights** and select an organization. The web Insights page opens in that organization's scope.

## API

The organization scope reads three routes on Solus Cloud (`packages/contracts/src/organization-insights.ts`). Each route is `GET` and is for members of the organization:

- `/v1/organizations/{organizationId}/insights/summary`: the totals, the chart, and the filter choices.
- `/v1/organizations/{organizationId}/insights/turns`: one page of turns.
- `/v1/organizations/{organizationId}/insights/turns/{turnId}`: one turn and its spans.

A person who is not a member gets 404. A turn that you cannot see also gets 404. Desktop sends the requests from the main process. Web sends them with the page's sign-in.
