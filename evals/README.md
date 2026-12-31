# Evals

Use an eval when a change to a prompt, skill, tool description, schema or result could change how a model behaves. Follow [T3 Code's eval conventions](https://github.com/pingdotgg/t3code/blob/main/evals/README.md).

| Eval | Measures |
| --- | --- |
| [command-approvals](command-approvals/) | Does Claude resume with the requested permissions, avoid unnecessary Bash prompts and still ask about risky commands? Offline replay. |
| [orchestration](orchestration/) | Does the parent read existing evidence, ask a child for missing information, or steer work in progress? Does it keep its sessions’ reports together unless one is needed first? |
| [pull-request-read](pull-request-read/) | Does the agent read a pull request's file list when that is enough, and the patch when it is not? Does it keep binary files apart from unknown counts? |
| [sudo-fingerprint](sudo-fingerprint/) | Does the agent tell the person to touch the fingerprint reader before a sudo command waits for it? Does it say nothing about a reader when no command waits? |
| [visual-artifacts](visual-artifacts/) | Does the visual skill produce a usable, accurate answer across screen sizes and themes? Does it respect a request for plain text? |

## Run an eval

In a Solus chat for this repo, ask “Run the visual artifacts eval” or “Run the visual artifacts eval for project-overlap and compare with runs/before.” The [chat workflow](../.agents/skills/run-visual-eval/SKILL.md) uses the connected provider, runs each sample in a visible child session and returns an interactive gallery. For headless runs use the following workflow.

1. Run `bun install` at the repository root. Follow the suite README for credentials and prerequisites. Keep keys in the environment or the ignored root `.env`.
2. From `evals/`, run `bun run <suite> --case <id> --samples 1 --out runs/before`. Use a fresh directory for every run. Git ignores `runs/`.
3. Change the product and run the same command with `--baseline runs/before/results.ndjson --out runs/after`. Use the same model, reasoning effort and cases.
4. Inspect the summary and grade blind pairs before opening the answer key. Report regressions, improvements and what the run cost.

CI runs `bun run --cwd evals check` and `bun run --cwd evals test` from the root. Only manual runs call models.

## The shape of an eval

- Give each suite a directory with `run.ts` and a matching script in [package.json](package.json).
- Explain the measurement, setup, flags, cost and how to add cases in its README.
- Store data in `cases.ts` or `cases/`. Give each case a stable ID, source, prompt and checks or rubric.
- Import production code or read the current skill from source. Keep expected answers and grading instructions out of model input.
- Require `--out <dir>` and support `--model <id>` and `--baseline <results>`. Support repeatable `--case <id>` for expensive runs.
- Save one result per sample and a human-readable summary or review. Keep automatic scoring in `grade.ts` with offline checks in `run.test.ts`. Randomize human comparisons and keep the answer key separate.

## Rules for cases

Reproduce a failure before fixing it, or record a good behavior worth protecting. Verify the original failure still reproduces if you change the case. Include ordinary control cases to catch overcorrection. Use synthetic or sanitized inputs and review every fixture for private data. Keep unreleased model details out of cases and fixtures.

Take independent samples. A case fails on a model if at least half its samples fail. Keep provider and infrastructure errors separate from model failures.

## Cost

Check the affected cases first. Before merging, run the whole suite for each target model and include usage in the summary. Never put a paid run in CI.

## Add an eval

Follow the closest suite. Register its script and add it to the table here. Extract a helper into `evals/shared/` when a second suite needs the same code.
