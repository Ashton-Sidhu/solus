import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import type { AgentId, AgentMetadata, AutomationAction, AutomationTrigger } from '@solus/contracts/types'
import { runnableAutomationAgent } from './model-picker-agents'

export interface AutomationTemplate {
  id: string
  name: string
  icon: 'book' | 'notes' | 'report' | 'diagram' | 'tests' | 'package' | 'computer'
  description: string
  shortDescription: string
  schedule: string
  prompt: string
  agentProvider?: AgentId
  modelId?: string
  runsInWorkspace?: boolean
  trigger: AutomationTrigger
}

export function draftAutomationPrompt(description: string, cwd: string): string {
  return [
    'Set up an automation for me:',
    '',
    description.trim(),
    '',
    `Create it with the manage_automations tool (action create), with its working directory set to ${cwd}. Write the instructions out in full — they are all the agent running it will see, so they have to stand alone without this conversation.`,
    'Save the automation paused (enabled: false) for review. Do not run it.',
    'If a cheap check can tell that there is nothing to do, such as no new commits, add it as the pre-run script (gate_script), so that the agent starts only when it is needed.',
    'Pick the schedule the description implies, and leave it manual if none is implied. Ask me before saving if the cadence or the scope is ambiguous.',
  ].join('\n')
}

export function automationTemplateAction(template: AutomationTemplate, cwd: string, agents: AgentMetadata[]): AutomationAction {
  const agentProvider = runnableAutomationAgent(agents, template.agentProvider)
  return {
    agentProvider,
    modelId: agentProvider === template.agentProvider ? template.modelId ?? null : null,
    reasoningEffort: 'medium',
    prompt: template.prompt,
    cwd: template.runsInWorkspace ? NEW_CHAT_DIRECTORY : cwd,
  }
}

function atHour(hour: number, day?: number): Pick<AutomationTemplate, 'trigger' | 'schedule'> {
  const frequency = day === undefined ? 'Daily' : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]
  return {
    trigger: { type: 'cron', expr: `0 ${hour} * * ${day ?? '*'}` },
    schedule: `${frequency}, ${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`,
  }
}

export const AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  {
    id: 'docs-sync',
    name: 'Docs sync',
    icon: 'book',
    description: 'Update docs for user-facing changes in the last 24 hours.',
    shortDescription: 'Update docs from yesterday’s changes.',
    prompt: [
      'Review the commits from the last 24 hours and bring the documentation back in line with them.',
      '',
      'Only consider user-facing changes: new or removed features, changed flags, renamed commands, altered defaults, breaking API changes. Ignore refactors, formatting and internal-only work.',
      '',
      'For each one, find the pages that describe the old behaviour and update them. Do not invent documentation for things that were never documented. If nothing user-facing landed, say so and make no edits.',
    ].join('\n'),
    ...atHour(6),
  },
  {
    id: 'release-notes',
    name: 'Release notes from merged PRs',
    icon: 'notes',
    description: 'Draft release notes from PRs merged since the last tag.',
    shortDescription: 'Draft notes since the last release.',
    prompt: [
      'Draft release notes for the changes merged since the most recent git tag.',
      '',
      'Collect the merged pull requests in that range and group them under Features, Fixes and Internal. Write each entry from the user\'s point of view — what changed for them — rather than restating the commit subject. Call out breaking changes in their own section at the top.',
      '',
      'Leave the notes as a draft for review; do not tag or publish a release.',
    ].join('\n'),
    trigger: { type: 'manual' },
    schedule: 'Manual',
  },
  {
    id: 'weekly-work-report',
    name: 'Weekly work report',
    icon: 'report',
    description: 'Summarize the past week of work across all projects.',
    shortDescription: 'Summarize the week across projects.',
    prompt: [
      'Draft a manager-ready report of what I accomplished in the past seven days.',
      '',
      'Use the Solus session-history tools to find every session active during that exact seven-day window across all projects and worktrees, then read each relevant session. Do not rely on memory, and do not limit the review to this automation\'s working directory. Deduplicate follow-up sessions and parallel agent work that contributed to the same outcome. If the available history or tools prevent complete coverage, state the gap clearly instead of guessing.',
      '',
      'Organize the report by outcome, not by session or chronology. For each outcome, explain what changed, why it mattered, and the current status. Include a short Highlights section, a concise project-by-project summary, and separate sections for In progress, Blockers or decisions needed, and Next week. Omit empty sections.',
      '',
      'Write in first person, expand internal shorthand, and keep the tone factual and suitable to send directly to a manager. Do not expose private chain-of-thought, raw prompts, session IDs, tool logs, or implementation noise. Preserve concrete evidence such as shipped features, fixed defects, tests, releases, documentation, and measurable results when the sessions support it.',
    ].join('\n'),
    ...atHour(12, 5),
  },
  {
    id: 'architecture-diagram',
    name: 'Architecture diagram',
    icon: 'diagram',
    description: 'Update the diagram when services or data flows change.',
    shortDescription: 'Keep the project diagram up to date.',
    prompt: [
      'Keep this project\'s architecture diagram current.',
      '',
      'Walk the repository and map its services, data flow and entry points — how a request or user action travels from the outermost boundary through to storage. Compare that against the existing architecture diagram if one exists.',
      '',
      'If nothing structural has changed since the last run, say so and stop without editing anything. Otherwise update the diagram to match, and note in your summary exactly which structures moved and why.',
    ].join('\n'),
    ...atHour(7),
  },
  {
    id: 'flaky-tests',
    name: 'Flaky test report',
    icon: 'tests',
    description: 'Rerun tests and file one issue for inconsistent results.',
    shortDescription: 'Flag tests with inconsistent results.',
    prompt: [
      'Find the flaky tests in this project.',
      '',
      'Run the full test suite several times against an unchanged working tree and record which tests do not produce the same result every time. A test that fails consistently is broken, not flaky — leave those out.',
      '',
      'File a single issue listing the flaky tests, each with its failure rate across the runs and the failure output. If nothing was flaky, say so and file nothing.',
    ].join('\n'),
    ...atHour(21, 0),
  },
  {
    id: 'dependency-upkeep',
    name: 'Dependency upkeep',
    icon: 'package',
    description: 'Test updates and open a small PR for each change.',
    shortDescription: 'Test updates and open small PRs.',
    prompt: [
      'Bring this project\'s dependencies up to date, conservatively.',
      '',
      'List the outdated and vulnerable packages, then handle them one at a time — security fixes first, then patch and minor bumps. Run the test suite after each bump and stop on the first failure rather than batching everything together.',
      '',
      'Open one small pull request per bump (or per tightly-coupled group) so each can be reviewed and reverted on its own. Leave major-version bumps out; report them for a human to decide.',
    ].join('\n'),
    ...atHour(8, 1),
  },
  {
    id: 'computer-maintenance',
    name: 'Computer maintenance',
    icon: 'computer',
    description: 'Clear stale caches and stop leftover test processes.',
    shortDescription: 'Clear stale caches and test processes.',
    prompt: [
      'Keep this computer running smoothly with a conservative maintenance pass.',
      '',
      'First, find headless processes left behind by completed test runs. Never kill by name or pattern. For every candidate, verify its exact PID, command, parent process, working directory and age; exclude active Solus sessions, agents, development servers and any process whose ownership or purpose is uncertain. Gracefully terminate only verified stale test-owned processes, one exact PID at a time, and use a forced termination only for that same PID if it does not exit after a reasonable wait.',
      '',
      'Next, inspect development caches and broader user caches. Remove only data that is clearly regenerable and stale, such as obsolete package-manager downloads, build caches, test artifacts and application caches. Never remove credentials, browser profiles, session state, source files, databases, Solus data, or anything inside an active project that is not a cache. Measure disk usage before and after each cleanup and skip anything ambiguous.',
      '',
      'Finally, audit disk pressure, startup items, unusually resource-heavy background processes, oversized logs, abandoned temporary files and other maintenance opportunities. Do not make additional changes during this audit. Report each opportunity with its evidence, likely benefit, risk and a specific recommended next step.',
      '',
      'Finish with a concise summary of exact processes stopped, cache locations cleared, space recovered, items skipped for safety and further opportunities. If no safe cleanup is available, make no changes and say so.',
    ].join('\n'),
    agentProvider: 'codex',
    modelId: 'gpt-6-luna',
    runsInWorkspace: true,
    ...atHour(3, 0),
  },
]
