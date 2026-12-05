import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { DEFAULT_CODEBASE_NAMING, validGeneratedCodebaseName, type CodebaseNaming } from '@solus/contracts/codebases'
import type { ExecutionPreferences } from '@solus/contracts/settings'
import type { AgentDispatcher } from '../agents/agent-runner'
import { TextGenerator } from '../agents/text-generator'
import type { AgentTool } from '../agents/tools/agent-tool'
import { writingBackendFor } from '../agents/writing-backend'
import { resolveTextGenerationModel } from '../../host/settings'
import { createLogger } from '../../logger'
import { loadProjectConfig } from '../../project-config/project-config'
import type { SeatResolver } from '../seats/seat-manager'

const log = createLogger('SessionRuntime', 'codebase-name.ts')


const CODEBASE_NAME_TOOL = 'submit_codebase_name'
const README_BYTES = 600
const README_NAMES = ['README.md', 'readme.md', 'README']

const codebaseNameSchema = z.object({ name: z.string().min(1) })

export interface NamedFolder {
  name: string
  path?: string
}

export async function resolveCodebaseNaming(projectFolder: string, personal: CodebaseNaming | undefined): Promise<CodebaseNaming> {
  return (await loadProjectConfig(projectFolder))?.codebaseNaming ?? personal ?? DEFAULT_CODEBASE_NAMING
}

function codebaseNameTool(capture: (name: string) => void): AgentTool {
  return {
    name: CODEBASE_NAME_TOOL,
    description: 'Submit the short name for the set of projects. This call is your whole answer.',
    inputFields: {
      name: z.string().describe('One to three words, letters and digits only, at most 32 characters.'),
    },
    requiresApproval: false,
    alwaysLoad: true,
    execute: async (args) => {
      const { name } = codebaseNameSchema.parse(args)
      capture(name)
      return { ok: true, text: `Named the codebase "${name}".` }
    },
  }
}

async function readmeStartOf(folder: string): Promise<string> {
  for (const name of README_NAMES) {
    const file = await open(join(folder, name), 'r').catch(() => null)
    if (!file) continue
    try {
      const { bytesRead, buffer } = await file.read(Buffer.alloc(README_BYTES), 0, README_BYTES, 0)
      return buffer.subarray(0, bytesRead).toString('utf-8').replace(/\s+/g, ' ').trim()
    } catch {
      return ''
    } finally {
      await file.close()
    }
  }
  return ''
}

async function promptFor(folders: readonly NamedFolder[]): Promise<string> {
  const lines = await Promise.all(folders.map(async (folder) => {
    const readme = folder.path ? await readmeStartOf(folder.path) : ''
    return readme ? `- ${folder.name}: ${readme}` : `- ${folder.name}`
  }))
  return [
    'Name the product or the system that these project folders are parts of.',
    `Submit the name by calling ${CODEBASE_NAME_TOOL} exactly once. The tool call is your whole answer.`,
    'Use one to three words, letters and digits only, no punctuation, at most 32 characters.',
    'Do not use generic words such as codebase, project, repository, or workspace.',
    'Do not explain or write prose.',
    '',
    'Folders:',
    ...lines,
  ].join('\n')
}

export async function generateCodebaseName(
  dispatcher: AgentDispatcher,
  folders: readonly NamedFolder[],
  cwd: string,
  seatFor: SeatResolver | undefined,
  preferences: Pick<ExecutionPreferences, 'textGenerationModel'> | undefined,
  organizationId: string,
): Promise<string | null> {
  const backend = await writingBackendFor(resolveTextGenerationModel(preferences), seatFor, organizationId)
  if (!backend) return null
  let submitted: string | null = null
  const submission = new AbortController()
  try {
    await new TextGenerator(dispatcher).generate({
      organizationId: backend.organizationId,
      provider: backend.provider,
      model: backend.model,
      seat: backend.seat,
      reasoningEffort: 'low',
      cwd,
      prompt: await promptFor(folders),
      tools: [codebaseNameTool((name) => {
        submitted = name
        submission.abort()
      })],
      abortSignal: submission.signal,
      unattended: true,
      bare: { webAccess: false },
      maxTurns: 2,
      timeoutMs: 30_000,
    })
  } catch (error) {
    if (!submitted) log.warn('codebase_name_generation_failed', { provider: backend.provider, model: backend.model, error: error instanceof Error ? error.message : String(error) })
  }
  const name = submitted ? validGeneratedCodebaseName(submitted) : null
  log.info('codebase_name_generated', { provider: backend.provider, model: backend.model, submitted: submitted !== null, valid: name !== null })
  return name
}
