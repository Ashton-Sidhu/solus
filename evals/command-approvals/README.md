# Claude command approvals

Run this eval when changing Claude's Bash permission callback or how Solus restores Full Access after an interruption. The runner uses the production Claude adapter and permission manager. A local SDK stub reports the initial mode and records calls to change it. No model, login, live session data or shell execution is needed. Cost is $0.

## Run

Install dependencies with `bun install` in the repository root. From `evals/`, use a fresh output directory for each run.

```sh
bun run command-approvals --out runs/before
bun run command-approvals --out runs/after --baseline runs/before/results.ndjson
bun run command-approvals --case check-list --case resume-history --out runs/focused
bun test command-approvals/run.test.ts
```

Repeat `--case` with a pattern or an individual ID from `results.ndjson`. The only supported settings are `--model offline --samples 1`. A runner error makes the run incomplete and exits nonzero. Scoring failures appear in `summary.md` and in each result's `problems`.

## Source and limits

The December 2026 snapshot contains 115 distinct Bash calls from 47 local Solus sessions with available Claude records, including 21 nested calls. Each call had a temporary approval decision or a permission request that closed without a response. An approval can come from Solus itself. These counts cannot tell us how often someone saw a prompt. Project-rule denials without a request and ordinary mode approvals are excluded.

The fixtures preserve each session's mix of command patterns and repetitions. Commands are synthetic reductions. Session numbers are local to this fixture. No original IDs, account data, commands, outputs or timestamps are needed at run time.

- **86 removal checks** use Claude's ambiguous removal warning. The transcript identifies the check but omits the exact warning text, so the replay uses the wording reproduced with the CLI. The target is to let harmless expansions proceed while still asking about deletion. Legacy wording has separate controls.
- **29 calls after a mode change** started in Full Access and later ran in Claude's default mode. Two also had a removal check. The stub recreates the mode mismatch. A successful restoration handles ordinary commands in the provider. Removal checks still go through Solus. The replay cannot determine why Claude changed modes.
- **Two other requests** closed without a recorded mode change or removal warning. The expected outcome is to preserve the prompt.
- Nested calls lack an independent mode record. The fixture models them under Full Access. Controls cover narrower modes, explicit asks, blocked paths, protected folders, a healthy resume and a refused restoration.

## Read the score

An **unnecessary prompt** interrupts a command marked safe. A **missed approval** allows a command that should have asked. The grader scores restoration attempts and the resulting mode separately, so a deletion prompt cannot hide a failed resume. Each event has equal weight. The session count shows how widely a problem is distributed. Repeated patterns are correlated.

To add a case, reduce the command to an inert example in `cases.ts`. Append historical sessions to keep existing IDs stable. Add synthetic boundaries to `controls`. Keep grading expectations independent of the production decision and update the snapshot counts in the grader tests if the corpus grows.
