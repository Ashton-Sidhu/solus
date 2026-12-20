# Product feedback

A person can send feedback about Solus itself (a bug, a problem, or an idea) to the Solus developers. The agent of the session writes the report, and the person approves it before anything leaves Solus.

## Flow

1. The person types `/solus-feedback <what happened>` in the composer, or asks the agent in their own words.
2. The agent writes a short report from the note and the session, and calls the `solus_feedback` tool with a title and a body. The tool adds the Solus version, the platform, and the provider to the body.
3. The session shows the **Feedback for Solus** card, laid out like a GitHub issue draft: the destination (`Ashton-Sidhu/solus`, public, new issue on GitHub), the issue title, and the description rendered as Markdown. The version line that Solus added shows below the description.
4. The card is step 1 of 2. **Open draft on GitHub** opens the new-issue page on GitHub with the same title and body filled in, and the person submits it there (step 2). **Don't send** sends nothing. A message typed in the composer also declines the card, so the person can ask the agent to change the report.

Solus never posts the issue itself. The client builds the GitHub address from the approved title and body (`productFeedbackIssueUrl` in `packages/contracts/src/product-feedback.ts`), so the agent cannot choose another destination. Another agent cannot answer the card.

## Where it is available

- Only outside development builds. The composer offers `/solus-feedback` only when `import.meta.env.DEV` is false, and the host offers the `solus_feedback` tool only when `isPackagedRuntime()` is true. In a development build, change the code directly.
- Claude and Codex both get the tool. A person can turn it off in the Sessions group of the Solus tools.
- Desktop and web show the card. The mobile app does not have its own card yet: there the request shows as a plain question, and any answer from it declines.
