import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk'
import { join } from 'node:path'
import { z } from 'zod'
import { runtimeInstructions } from '../../packages/server/src/execution/agents/runtime-instructions'
import { listedRows, pullRequest, wholePatch, type Case, type ListedRow } from './cases'
import { callSchema, inputSchema, type Call } from './grade'

// Load production code at runtime. The definition and the result are the ones an agent gets; only
// the code host below them is synthetic.
const server = join(import.meta.dir, '../../packages/server/src')
type CodeHost = ReturnType<typeof codeHost>
const { pullRequestTools } = z.object({ pullRequestTools: z.object({ prRead: z.object({
  name: z.string(), description: z.string(), inputFields: z.record(z.string(), z.instanceof(z.ZodType)),
}) }) }).parse(await import(join(server, 'execution/agents/tools/pull-request-tools.ts')))
const { readSections } = z.object({ readSections: z.custom<(host: CodeHost, number: number, input: Call['input']) => Promise<object>>((value) => value instanceof Function) }).parse(await import(join(server, 'execution/agents/tools/pull-request-read.ts')))
const { githubFilesToUnifiedPatch } = z.object({ githubFilesToUnifiedPatch: z.custom<(rows: ListedRow[]) => { patch: string }>((value) => value instanceof Function) }).parse(await import(join(server, 'providers/github/provider.ts')))
const definition = pullRequestTools.prRead

const summary = {
  number: pullRequest.number, url: pullRequest.url, title: 'Move the outbox and refresh the data', state: 'open', isDraft: false,
  author: 'sam', headBranch: 'move-outbox', baseBranch: 'main', headSha: pullRequest.headSha, baseSha: pullRequest.baseSha,
  mergeability: 'mergeable', behindBy: 0, autoMergeEnabled: false, checksIncomplete: false,
  checkRuns: ['build', 'lint'].map((name) => ({ name, required: true, check: { name, inFlight: false, conclusion: 'success', detailsUrl: null } })),
  unresolvedThreads: 0, unresolvedThreadsTruncated: false,
}

function codeHost(item: Case) {
  const whole = item.host === 'whole'
  return {
    repo: { host: 'github.com', owner: 'acme', repo: 'app' },
    provider: { review: {
      agentPullRequestSummary: async () => ({ ...summary, changedFiles: whole ? 8 : listedRows.length }),
      getPullRequestDiffBase: async () => pullRequest.baseSha,
      getPullRequestDiff: async () => whole
        ? { patch: wholePatch, truncated: true, nextCursor: null }
        : { ...githubFilesToUnifiedPatch(listedRows), nextCursor: null },
      agentPullRequestFiles: async () => {
        const files = z.object({ patchFiles: z.custom<(patch: string) => object[]>((value) => value instanceof Function), listedFiles: z.custom<(rows: ListedRow[]) => object[]>((value) => value instanceof Function) }).parse(await import(join(server, 'providers/github/pull-request-files.ts')))
        return { files: whole ? files.patchFiles(wholePatch) : files.listedFiles(listedRows), partial: !whole, nextCursor: null }
      },
    } },
  }
}

export async function sample(item: Case, model: string, cwd: string) {
  const calls: Call[] = []
  const host = codeHost(item)
  const read = tool(definition.name, definition.description, definition.inputFields, async (args) => {
    const input = inputSchema.parse(args)
    const text = await readSections(host, pullRequest.number, input).then((result) => JSON.stringify(result), String)
    calls.push(callSchema.parse({ name: definition.name, input, resultCharacters: text.length }))
    return { content: [{ type: 'text', text }] }
  })
  const instructions = runtimeInstructions({ harness: 'Claude Code', model, reasoningEffort: 'low', workingDirectory: cwd }, [definition])
  const stream = query({
    prompt: item.prompt,
    options: {
      cwd, model, effort: 'low', maxTurns: 12, persistSession: false, settingSources: [], tools: [],
      systemPrompt: `${instructions}\n\nPull request #${pullRequest.number} (${pullRequest.url}) is linked to this session. Its branch is not checked out.`,
      mcpServers: { solus: createSdkMcpServer({ name: 'solus', tools: [read] }) },
      strictMcpConfig: true, allowedTools: [`mcp__solus__${definition.name}`],
    },
  })
  for await (const event of stream) {
    if (event.type !== 'result') continue
    const resultCharacters = calls.reduce((total, call) => total + call.resultCharacters, 0)
    const trace = { calls, resultCharacters, cost: event.total_cost_usd, usage: event.modelUsage }
    if (event.subtype === 'error_max_turns') return { ...trace, answer: '', exhausted: true }
    if (event.subtype !== 'success' || event.is_error) throw new Error(event.subtype === 'success' ? event.result : event.subtype)
    return { ...trace, answer: event.result, exhausted: false }
  }
  throw new Error('No result from Claude Code')
}
