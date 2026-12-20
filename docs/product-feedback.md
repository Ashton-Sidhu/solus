# Product feedback

A person can send feedback about Solus itself (a bug, a problem, or an idea) to the Solus developers. The agent of the session writes the report, and the person approves it before anything leaves Solus.

## Flow

1. The person types `/solus-feedback <what happened>` in the composer, or asks the agent in their own words.
2. The agent writes a short report from the note and the session, and calls the `solus_feedback` tool with a title and a body. The tool adds the Solus version, the platform, and the provider to the body.
3. The session shows the **Send feedback to Solus** card with the issue title, the destination (a public issue in `Ashton-Sidhu/solus`), the GitHub account it posts as, and the full description as it will appear on GitHub, including the version line.
4. **Send** files the issue with the person's own GitHub connection, and the agent replies with its link. **Don't send** sends nothing. A message typed in the composer also declines the card, so the person can ask the agent to change the report.

The host files the issue only after the person approves the card, and the repository is fixed in `packages/contracts/src/product-feedback.ts`, so the agent cannot choose another destination. Another agent cannot answer the card.

## Where it is available

- Only outside development builds. The composer offers `/solus-feedback` only when `import.meta.env.DEV` is false, and the host offers the `solus_feedback` tool only when `isPackagedRuntime()` is true. In a development build, change the code directly.
- Only with a working GitHub connection: the person's GitHub integration in Settings, or the GitHub CLI signed in on the host (`gh auth login`). The composer offers `/solus-feedback` only when the host reports one for the person (`githubConnected` in their connection info), and the tool checks the token with GitHub before it shows a card. Without one, the tool tells the agent to ask the person to connect GitHub.
- Claude and Codex both get the tool. A person can turn it off in the Sessions group of the Solus tools.
- Desktop and web show the card. The mobile app does not have its own card yet: there the request shows as a plain question, and any answer from it declines.
