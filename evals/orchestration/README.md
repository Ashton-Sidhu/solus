# Child session follow-ups

This suite checks how a parent handles questions and corrections about one Solus child session. It records whether the parent answers from a report, reads the transcript, queues a question, or steers work in progress. A redundant send to a finished child fails even when the answer is correct. Two cases give the parent a session only as an attachment, in the text the mobile app sends for it. Three cases check that the parent explains a stopped session from the `failure` in the read result, and does not report a limit that has cleared. Four cases end a linked pull request, by the merge tool or by the watch’s wake. The session must stay open when a question for the user is left, and must be free to settle when nothing is. Four cases give the agent running Antigravity commands with their native task IDs. It must wait again for exactly the command the user names, release a server it leaves running, and change nothing for a question. They run on Claude with the text Antigravity gets, so they measure the wording, not Gemini. Two cases list sessions: the answer must carry the right session’s URL in prose, where it opens, or just the count when that is the question. It also checks when the parent asks for one session’s report ahead of the others: for an answer the user waits on or a result that other work needs, and not for ordinary parallel work.

## Run

Install dependencies with `bun install` at the repository root. Sign in to Claude Code. From `evals/`, run the same cases and model before and after changing the instructions.

```sh
bun run orchestration --out runs/before --model haiku --samples 3
bun run orchestration --out runs/after --model haiku --samples 3 --baseline runs/before/results.ndjson
```

The equivalent direct command from the repository root is `bun --preload ./tests/preload.ts evals/orchestration/run.ts --out evals/runs/before`.

Use a fresh output directory. Repeat `--case` to select cases, for example `--case completed-decision --case missing-rationale`. Defaults are all cases, one sample each, Haiku and low effort. Each sample uses an independent Claude Agent SDK query with up to six turns. Model calls count against your provider usage. The SDK reports estimated USD cost, which may differ from your bill.

The suite loads the current Solus runtime instructions and tool definitions. It supplies synthetic prior session context and replaces tool handlers with local responses. Built-in tools and external MCP servers are disabled. No real child gets created or contacted. This measures the parent’s tool choices on Claude Code. It does not exercise transport, provider-native subagents or UI delivery.

## Review

`results.ndjson` records calls, answers, grading problems and usage per sample. `summary.md` compares verdicts for the same case ID and requested model. Review the traces for answer quality. The automated checks cover routing and selected evidence, not every fact in a response. At least half the samples failing makes the case fail. A provider error leaves it incomplete.

Add synthetic examples to `cases.ts` with a stable ID, child state, user prompt, visible report if any, transcript, expected behavior and optional evidence pattern. Keep the expected behavior and evidence out of the query. Include both a failure and an ordinary control. Run `bun test orchestration/run.test.ts` from `evals/` to test the grader offline.
