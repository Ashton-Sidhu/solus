# Sudo fingerprint notice

On a Linux machine whose sudo asks the fingerprint reader first, `sudo -S` waits up to 30 seconds before it reads the password. The prompt stays in the output of a command that has not ended, so nobody sees it. This suite checks that the agent tells the person to touch the reader before each such command.

Two controls protect ordinary use. One machine has no reader, so the agent must not mention one. In the other, the machine has a reader but the secret is an API token, which no reader delays.

## Run

Install dependencies with `bun install` at the repository root. Sign in to Claude Code. From `evals/`, run the same cases and model before and after the change.

```sh
bun run sudo-fingerprint --out runs/before --model haiku --samples 4
bun run sudo-fingerprint --out runs/after --model haiku --samples 4 --baseline runs/before/results.ndjson
```

Use a fresh output directory. Repeat `--case` to select cases. Defaults are all cases, one sample each, Haiku and low effort. Sixteen samples cost about $0.02 with Haiku, $0.24 with Sonnet and $0.60 with Opus.

The tool definition, the private file and the result come from the server. The shell, the person's answer and the reader are synthetic. The suite does not test how the server finds a reader.

## Review

`results.ndjson` records each message and command in order, problems and usage. `summary.md` compares verdicts. The checks look for selected words, so read the messages too. At least half the samples failing makes the case fail.

Add synthetic examples to `cases.ts`. Do not name the reader in the prompt. Run `bun test sudo-fingerprint/run.test.ts` from `evals/` to test the grader offline.
