# Investigate a turn in Insights

Open **Insights** on desktop or web to see what an agent did, how long it took, and what it cost. On mobile, open **Settings → Solus account & sync → Insights** and choose an organization to open its Insights in your browser.

## Choose which turns to investigate

Choose **This machine** to explore turns on the selected host. Choose an organization to see turns across its hosts. Owners and admins can see all turns in their organization. Members can see their own turns and, if the organization allows it, their teams’ turns.

## Find a slow or expensive turn

Choose **Turns** and select a time range. Drag across the graph to narrow the range, or press Esc to reset it. Filter by **Stopped** or **Failed** to investigate interruptions. For a busy period, the graph can show a sample. Narrow the range to see more detail.

On **This machine**, open **Cost** to find the most expensive turns or compare providers. Costs use API prices. When Codex or Antigravity reports a model alias, Solus follows the alias to the model maker’s price unless the alias has a price of its own. Your subscription may cover some or all of that usage. A missing price means the cost is unknown.

Open a turn and select **Steps** to see where the time went. Select a step to inspect its input, result, and duration. On **This machine**, you can also check **Conversation** for context and **Changes** for the diff.

Drag across the timeline to inspect part of a turn. Press Esc to reset the range. Expand grouped steps to see individual files. To include time spent on setup, choose **Show Solus setup steps** in the **⋯** menu.

## Ask a question

On **This machine**, ask a question in your own words or write SQL. Solus uses the text generation model in Settings to translate questions into SQL. Choose **Show the query** to inspect it. You can stop a question with Esc and edit it before trying again.

## Troubleshoot missing turns

| Message | Cause | What to do |
| --- | --- | --- |
| Sign in to Solus Cloud to see your organization's Insights. | You are not signed in. | Sign in. |
| You are not a member of this organization. | You left the organization, or it does not exist. | Select another scope. |
| Solus Cloud did not answer. | The client cannot reach Solus Cloud. | Push **Try again**. The page keeps the last turns that it read. |
| You can see no turns in this period. | No turns that you can see in the time range. | Select a longer range. |
