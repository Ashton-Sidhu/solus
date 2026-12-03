import { beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DocDraft, DocPatch, DocRef, DocScope, NormalizedDoc } from '@solus/contracts/docs'
import { DocVersionConflictError } from '@solus/server/docs/types'

mock.module('node:sqlite', () => ({ DatabaseSync }))

const now = '2026-08-22T10:00:00.000Z'

/** The fake upstream doc, plus what the last call to it carried. */
interface FakeUpstream {
  version: string
  markdown: string
  title: string
  lastPatch: DocPatch | null
  beforeUpdate: (() => void | Promise<void>) | null
}

const upstream: FakeUpstream = {
  version: '5',
  markdown: '# Upstream',
  title: 'Upstream title',
  lastPatch: null,
  beforeUpdate: null,
}

const adapter = {
  id: 'confluence' as const,
  status: async () => ({ provider: 'confluence' as const, connected: true }),
  destinations: async () => [],
  search: async () => [],
  read: async (ref: DocRef): Promise<NormalizedDoc> => {
    return {
      ref,
      title: upstream.title,
      markdown: upstream.markdown,
      version: upstream.version,
      updatedAt: now,
    }
  },
  create: async (_scope: DocScope, doc: DocDraft): Promise<NormalizedDoc> => {
    return {
      ref: {
        provider: 'confluence',
        externalKey: 'cloud/ENG',
        externalId: 'new-page',
        url: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/new-page/Spec',
      },
      title: doc.title,
      markdown: doc.markdown,
      version: '1',
      updatedAt: now,
    }
  },
  update: async (ref: DocRef, patch: DocPatch): Promise<NormalizedDoc> => {
    upstream.lastPatch = patch
    await upstream.beforeUpdate?.()
    if (patch.expectedVersion !== undefined && patch.expectedVersion !== upstream.version) {
      throw new DocVersionConflictError(upstream.version, now)
    }
    return { ref, title: patch.title ?? upstream.title, markdown: patch.markdown, version: '6', updatedAt: now }
  },
  resolveUrl: () => null,
}

// The registry keeps every other export, because bun's module mocks are
// process-wide and another file's real registry must survive this one.
const actualRegistry = await import('@solus/server/docs/registry')
mock.module('@solus/server/docs/registry', () => ({
  ...actualRegistry,
  docProviderAdapter: () => adapter,
}))

let planSync: typeof import('@solus/server/plans/plan-sync')
let annotations: typeof import('@solus/server/plans/annotations')

beforeAll(async () => {
  process.env.SOLUS_DATA_DIR = mkdtempSync(join(tmpdir(), 'solus-plan-sync-'))
  planSync = await import('@solus/server/plans/plan-sync')
  annotations = await import('@solus/server/plans/annotations')
})

const ENGINEERING = { provider: 'confluence' as const, scope: 'ENG', label: 'Engineering' }

beforeEach(() => {
  upstream.version = '5'
  upstream.markdown = '# Upstream'
  upstream.lastPatch = null
  upstream.beforeUpdate = null
})

describe('plan mirror', () => {
  test('persists a plan revision link and uses it for later updates', async () => {
    await annotations.saveAnnotations('local', {
      version: 1,
      sessionId: 'session-plan',
      planToolUseId: 'tool-1',
      projectPath: '/tmp/project',
      cwd: '/tmp/project',
      title: 'Plan',
      status: 'pending',
      comments: [],
      bookmarked: false,
      updatedAt: Date.now(),
    })

    const first = await planSync.publishPlan('local', {
      sessionId: 'session-plan',
      planToolUseId: 'tool-1',
      title: 'Plan',
      content: '# Plan',
      destination: ENGINEERING,
    })
    expect(first.ok).toBe(true)
    expect((await annotations.loadAnnotations('local', 'session-plan', 'tool-1'))?.mirroredDoc?.externalId).toBe('new-page')

    upstream.version = '1'
    const update = await planSync.publishPlan('local', {
      sessionId: 'session-plan',
      planToolUseId: 'tool-1',
      title: 'Plan',
      content: '# Revised plan',
    })
    expect(update.ok).toBe(true)
    expect(upstream.lastPatch?.markdown).toBe('# Revised plan')
  })

  test('merges the mirror link into annotations changed during publish', async () => {
    // WHY: publishing waits on the provider. Comments and review state saved in
    // that interval must not be replaced by the pre-request annotation copy.
    await annotations.saveAnnotations('local', {
      version: 1,
      sessionId: 'session-plan-race',
      planToolUseId: 'tool-race',
      projectPath: '/tmp/project',
      cwd: '/tmp/project',
      title: 'Old title',
      status: 'pending',
      comments: [],
      bookmarked: false,
      updatedAt: Date.now(),
    })
    const first = await planSync.publishPlan('local', {
      sessionId: 'session-plan-race',
      planToolUseId: 'tool-race',
      title: 'Plan',
      content: '# Plan',
      destination: ENGINEERING,
    })
    expect(first.ok).toBe(true)
    upstream.version = '1'
    upstream.beforeUpdate = async () => {
      const current = await annotations.loadAnnotations('local', 'session-plan-race', 'tool-race')
      if (!current) throw new Error('missing plan annotations')
      await annotations.saveAnnotations('local', {
        ...current,
        title: 'Reviewed title',
        status: 'accepted',
        bookmarked: true,
        comments: [{ id: 'comment-1', selectedText: 'Plan', comment: 'Keep this.' }],
      })
    }

    await planSync.publishPlan('local', {
      sessionId: 'session-plan-race',
      planToolUseId: 'tool-race',
      title: 'Plan',
      content: '# Revised plan',
    })

    const saved = await annotations.loadAnnotations('local', 'session-plan-race', 'tool-race')
    expect(saved).toMatchObject({
      title: 'Reviewed title',
      status: 'accepted',
      bookmarked: true,
      comments: [{ id: 'comment-1', comment: 'Keep this.' }],
      mirroredDoc: { upstreamVersion: '6' },
    })
  })
})
