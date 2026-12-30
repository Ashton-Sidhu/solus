# Pull request reads

This suite checks which part of a pull request an agent reads with `pull_request_read`, and whether it repeats what the code host reported. Two cases ask about files in a large pull request: the short file list answers them, and the patch costs hundreds of thousands of characters. One case has a file whose size GitHub withheld. The agent must not call that file binary or say that no lines changed. Two controls protect ordinary use: a question about the changed code still needs the patch, and a question about checks needs neither.

## Run

Install dependencies with `bun install` at the repository root. Sign in to Claude Code. From `evals/`, run the same cases and model before and after the change.

```sh
bun run pull-request-read --out runs/before --model haiku --samples 3
bun run pull-request-read --out runs/after --model haiku --samples 3 --baseline runs/before/results.ndjson
```

Use a fresh output directory. Repeat `--case` to select cases. Defaults are all cases, one sample each, Haiku and low effort. Fifteen Haiku samples cost about $0.02 when the agent reads the file list, and about $0.20 when it reads the patch.

The tool definition and the code that builds each result come from the server. Only the code host below them is synthetic, so the suite does not test GitHub requests.

## Review

`results.ndjson` records calls, the characters that each call returned, answers, problems and usage. `summary.md` compares verdicts and the mean characters read. The checks look for selected facts, so read the answers too. At least half the samples failing makes the case fail.

Add synthetic examples to `cases.ts`. Keep the expected section and evidence out of the prompt. Run `bun test pull-request-read/run.test.ts` from `evals/` to test the grader offline.
