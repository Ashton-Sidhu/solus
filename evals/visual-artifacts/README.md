# Visual artifacts

This suite measures answers produced with the [Solus visual skill](../../resources/plugins/solus/skills/visual-artifacts/SKILL.md) and one prompt. The ten comparison prompts cover timelines, diagrams, charts and controls. Two additional cases check whether the model invents overlap from daily totals or draws a chart when asked for a sentence.

Both modes use Chromium for offline grading. Run `bun install` and `bun run playwright install chromium --only-shell` from the repository root.

## Run in Solus

In a Solus project chat, ask “Run the visual artifacts eval for project-overlap and one-sentence-latency.” Omit the case names for the full suite. To compare, ask “Run those cases again against the baseline in runs/before.” The [project skill](../../.agents/skills/run-visual-eval/SKILL.md) coordinates the run and displays the gallery.

Each sample gets a fresh child session and a separate working directory in the checkout. It reads the selected skill, uses the host preview tool for visuals and can revise its answer. Sessions share filesystem permissions and are charged to the connected provider. No separate API key is required. The default is one sample per case, in batches of four. Ask for three samples per case for regression decisions.

The chat agent runs the following steps. The shell alone cannot start authenticated child sessions.

1. From `evals/`, `bun run visual-artifacts --solus --out runs/before` creates a plan and numbered `batch-N.json` requests. Optionally specify one `--provider`, `--model` and `--reasoning` per run. Omit them to inherit Solus settings.
2. Pass each request to `solus_session_start` and retain its text receipt as `batch-N.txt`. Each child writes `answer.html` or `answer.txt` in its own sample directory. Only advance after the batch has finished.
3. `bun run visual-artifacts --collect --out runs/before` verifies the skill, cases, launch settings and answers, then runs the same checks as headless mode. Compare using a fresh directory and `--baseline runs/before/results.ndjson` during preparation. Baselines must use the same execution mode, provider, model and reasoning.

## Run headlessly

Set `OPENAI_API_KEY` in the environment or root `.env`. For a compatible Responses API endpoint, set `OPENAI_BASE_URL` to its API root including `/v1` and use that endpoint's key.

From `evals/`, try one sample first.

```sh
bun run visual-artifacts --case project-overlap --samples 1 --out runs/smoke
```

Capture the baseline before changing the skill, then compare against the working copy.

```sh
bun run visual-artifacts --out runs/before
bun run visual-artifacts --baseline runs/before/results.ndjson --out runs/after
```

| Flag | Meaning |
| --- | --- |
| `--out <dir>` | Required new directory. Existing runs are protected. |
| `--model <id>` | Repeat for multiple models. Defaults to `gpt-5-mini`. |
| `--case <id>` | Repeat for a subset. Defaults to all cases. |
| `--skill <file>` | Read a variant in place of the working copy. Front matter is stripped. |
| `--samples <n>` | Independent requests per case and model. Defaults to three. |
| `--reasoning <level>` | Defaults to `low`. |
| `--baseline <file>` | Earlier `results.ndjson` with a matching prompt, case, model, reasoning and sample number for each trial. |

A full headless run makes 36 requests per model. A comparison renders and scores earlier answers again with the current grader at no additional model cost. The provider bills input and output tokens. See `summary.md` for reported token counts and USD cost when the endpoint supplies it. A failed request stops the run, leaving completed rows in `results.ndjson`.

## Review

Headless runs measure the first answer to the skill body and the user prompt with tools disabled. Native runs measure the final answer after the session has had the opportunity to preview and revise it. Chromium renders each page in a network-isolated Solus sandbox at 390, 736 and 1088 pixels in light and dark mode. External assets are blocked. The automatic grade catches missing HTML, empty pages, horizontal overflow, script and console errors, and the plain-text control's response format.

Show the self-contained `review/gallery.html` in Solus. Reviewers can try controls, change themes, switch between blind answers, and copy ratings before the page reloads. Only the parent run directory contains the answer key. For offline review, give a reviewer only the `review/` directory. Read `review.json` with its screenshots, rubric and expected values. For each pair record A, B, tie or both failed and a reason. Check the main takeaway, data accuracy, legibility, theme fit and interaction logic in the supplied answer. Static captures only show initial state. Keep unverified interactions marked as such. Open `answer-key.json` after scoring. The summary's pass rate covers automatic checks alone.

## Add a case

Add a synthetic or sanitized example in [cases.ts](cases.ts) with a unique ID, source, kind, user prompt, expected facts and rubric. Set `expected.render` to `false` for a one-sentence control. Reproduce a regression on the previous skill first. For a new automatic check, add a passing example and its failure to [run.test.ts](run.test.ts) and run `bun run --cwd evals test` from the root.
