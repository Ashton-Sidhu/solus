import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { createLogger } from '../logger'
import { bundledResourcesDir } from '../platform/paths'
import type { AgentTool } from '../execution/agents/tools/agent-tool'
import type { WritingBackend } from '../execution/agents/writing-backend'
import type { TextGenerator } from '../execution/agents/text-generator'
import { runAsync } from './exec'
import { gitName } from './git-name'
import { GitProcessError } from './git-process'

const log = createLogger('PullRequestAuthoring', 'pull-request-authoring.ts')

const MAX_COMMIT_SUMMARY_CHARS = 12_000
const MAX_DIFF_STAT_CHARS = 12_000
const MAX_DIFF_PATCH_CHARS = 40_000
const MAX_DIFF_PATCH_BYTES = 2_000_000
const MAX_TEMPLATE_CHARS = 8_000

const TEMPLATE_FOLDERS = ['.github/', 'docs/', ''] as const
const TEMPLATE_NAME = /^pull_request_template\.(?:md|txt)$/i

export interface PullRequestDraft {
  title: string
  body: string
}

export interface PullRequestAuthoringContext {
  baseBranch: string
  headBranch: string
  commitSummary: string
  diffStat: string
  diffPatch: string
  template: string | null
}

export interface PullRequestWriter {
  backend: WritingBackend | null
  textGenerator: TextGenerator
  instructions: string
  allowCustomBody: boolean
  followPullRequestTemplate: boolean
}

function limit(value: string, max: number): string {
  if (value.length <= max) return value
  return `${value.slice(0, max).trimEnd()}\n\n[truncated]`
}

async function resolveBaseRef(cwd: string, baseBranch: string): Promise<string> {
  const remoteRef = `origin/${gitName(baseBranch)}`
  const exists = await runAsync('git', ['rev-parse', '--verify', remoteRef], cwd).then(
    () => true,
    () => false,
  )
  return exists ? remoteRef : baseBranch
}

async function readTemplate(cwd: string, baseRef: string): Promise<string | null> {
  const listing = await runAsync('git', ['ls-tree', '-z', '--name-only', '--full-tree', baseRef, '--', ...TEMPLATE_FOLDERS.map((folder) => folder || '.')], cwd, { raw: true })
    .catch(() => '')
  const paths = listing.split('\0')
  for (const folder of TEMPLATE_FOLDERS) {
    const candidates = paths
      .filter((path) => path.startsWith(folder) && TEMPLATE_NAME.test(path.slice(folder.length)))
      .sort((a, b) => Number(!/\.md$/i.test(a)) - Number(!/\.md$/i.test(b)))
    for (const templatePath of candidates) {
      const template = await runAsync('git', ['show', `${baseRef}:${templatePath}`], cwd, { raw: true })
        .catch(() => '')
      if (template.trim()) return limit(template.trim(), MAX_TEMPLATE_CHARS)
    }
  }
  return null
}

export async function readPullRequestAuthoringContext(
  cwd: string,
  baseBranch: string,
  headBranch: string,
  followPullRequestTemplate = true,
): Promise<PullRequestAuthoringContext> {
  const baseRef = await resolveBaseRef(cwd, baseBranch)
  const range = `${baseRef}..HEAD`
  const diffRange = `${baseRef}...HEAD`
  const [commitSummary, diffStat, diffPatch, template] = await Promise.all([
    runAsync('git', ['log', '--no-merges', '--no-show-signature', '--pretty=format:%s', range], cwd),
    runAsync('git', ['diff', '--stat', diffRange], cwd),
    runAsync('git', ['diff', '--no-ext-diff', '--unified=3', diffRange], cwd, {
      maxBuffer: MAX_DIFF_PATCH_BYTES,
    }).catch((error) => {
      if (error instanceof GitProcessError && error.reason === 'output-limit') return ''
      throw error
    }),
    followPullRequestTemplate ? readTemplate(cwd, baseRef) : Promise.resolve(null),
  ])
  return {
    baseBranch,
    headBranch,
    commitSummary: limit(commitSummary, MAX_COMMIT_SUMMARY_CHARS),
    diffStat: limit(diffStat, MAX_DIFF_STAT_CHARS),
    diffPatch: limit(diffPatch, MAX_DIFF_PATCH_CHARS),
    template,
  }
}

function bodyRulesFromSkill(skill: string): string[] {
  const section = skill.split(/^## Body rules$/m)[1]?.split(/^## /m)[0] ?? ''
  return section.split(/\r?\n/).filter((line) => line.startsWith('- ')).map((line) => line.slice(2).trim())
}

export async function readHouseBodyRules(): Promise<string[]> {
  const skillPath = join(bundledResourcesDir(), 'plugins', 'solus', 'skills', 'writing-pr', 'SKILL.md')
  try {
    return bodyRulesFromSkill(await readFile(skillPath, 'utf8'))
  } catch (error) {
    log.warn('pull_request_body_rules_missing', { skillPath, error: error instanceof Error ? error.message : String(error) })
    return []
  }
}

export function buildPullRequestAuthoringPrompt(
  context: PullRequestAuthoringContext,
  houseBodyRules: readonly string[],
  instructions = 'Use concise, specific source-control writing.',
  allowCustomBody = false,
): string {
  const bodyRules = context.template
    ? [
        'Follow the repository pull request template.',
        ...(allowCustomBody ? ['The repository pull request template takes precedence over custom instructions about the body.'] : []),
        'Fill its sections with facts from the commits and diff.',
        'Keep its Markdown structure and remove HTML comments.',
        'Fill a testing or validation section only because the template asks for one.',
      ]
    : allowCustomBody
      ? [
          'Custom instructions about the body take precedence over the default rules below, including a request for an empty body. To leave the body empty, submit an empty string.',
          'Default body rules:',
          ...houseBodyRules,
        ]
      : houseBodyRules
  return [
    'Write a pull request title and body for the complete branch change.',
    'Submit both fields with the provided tool. Do not answer with prose.',
    'The title must be concise, specific, and describe the user-visible outcome.',
    'Never invent a link, an image, or a number that the commits and diff do not contain.',
    '',
    'Writing policy:',
    instructions,
    ...bodyRules,
    '',
    `Base branch: ${context.baseBranch}`,
    `Head branch: ${context.headBranch}`,
    '',
    'Commits:',
    context.commitSummary || '(none)',
    '',
    'Diff stat:',
    context.diffStat || '(none)',
    '',
    'Diff patch:',
    context.diffPatch || '(none)',
    ...(context.template ? ['', 'Repository pull request template:', context.template] : []),
  ].join('\n')
}

function sanitizeTitle(value: string): string {
  const title = value.trim().split(/\r?\n/, 1)[0]?.trim().replace(/[.]+$/, '') ?? ''
  return title.slice(0, 200).trimEnd()
}

function sanitizeBody(value: string): string {
  return value.replace(/<!--[\s\S]*?-->/g, '').trim()
}

function createDraftTool(allowEmptyBody: boolean, capture: (draft: PullRequestDraft) => void): AgentTool {
  return {
    name: 'submit_pull_request_draft',
    description: 'Submit the final pull request title and Markdown body as the only answer.',
    inputFields: {
      title: z.string().describe('A concise, specific pull request title.'),
      body: z.string().describe('The complete Markdown pull request body.'),
    },
    requiresApproval: false,
    alwaysLoad: true,
    execute: async (args) => {
      const title = sanitizeTitle(args.title)
      const body = sanitizeBody(args.body)
      if (!title) return { ok: false, text: 'A title is required.' }
      if (!body && !allowEmptyBody) return { ok: false, text: 'A body is required.' }
      capture({ title, body })
      return { ok: true, text: 'Pull request draft submitted.' }
    },
  }
}

export function fallbackPullRequestDraft(context: PullRequestAuthoringContext): PullRequestDraft {
  const firstCommit = context.commitSummary.split(/\r?\n/).find((line) => line.trim())?.trim()
  const title = sanitizeTitle(firstCommit || `Update ${context.headBranch}`) || 'Update project changes'
  if (context.template) {
    const body = sanitizeBody(context.template)
    if (body) return { title, body }
  }
  return {
    title,
    body: [
      '## Summary',
      '',
      context.diffStat ? `- ${context.diffStat.split(/\r?\n/).join('\n- ')}` : '- Update project changes.',
    ].join('\n'),
  }
}

export async function authorPullRequest(
  cwd: string,
  baseBranch: string,
  headBranch: string,
  writer: PullRequestWriter,
): Promise<PullRequestDraft> {
  const context = await readPullRequestAuthoringContext(
    cwd,
    baseBranch,
    headBranch,
    writer.followPullRequestTemplate,
  )
  const { backend } = writer
  if (!backend) return fallbackPullRequestDraft(context)
  let submitted: PullRequestDraft | null = null
  await writer.textGenerator.generate({
    organizationId: backend.organizationId,
    provider: backend.provider,
    model: backend.model,
    seat: backend.seat,
    cwd,
    prompt: buildPullRequestAuthoringPrompt(context, await readHouseBodyRules(), writer.instructions, writer.allowCustomBody),
    tools: [createDraftTool(writer.allowCustomBody && !context.template, (draft) => { submitted = draft })],
    unattended: true,
    reasoningEffort: 'low',
    maxTurns: 2,
    timeoutMs: 60_000,
  }).catch(() => '')
  return submitted ?? fallbackPullRequestDraft(context)
}
