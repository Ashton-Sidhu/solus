# Visibility of turns in Insights

A session can have several participants. Attribute each turn to the person who ran it. Session ownership alone would expose other people’s prompts. Apply the same visibility rule to traces, summaries, and filter choices so even aggregate results respect access boundaries.

[Host visibility](../../packages/server/src/data/insights/visibility.ts) and organization visibility have different scopes. Team access is a Solus Cloud policy. A host cannot infer it from a local account or from access to the session. The SQL console can read the entire metrics database, so it requires host administrator access.
