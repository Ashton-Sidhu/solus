import { useState } from 'react'
import { Effect } from 'effect'
import { files } from '@solus/app'
import { pageClient } from '@solus/app/page'
import type { app } from '../../index'

const api = pageClient<typeof app>()

export default function RepositoryBrowser() {
  const [page, setPage] = useState(1)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const result = api.useQuery('list', { page })

  async function exportPage() {
    setExporting(true)
    setExportError('')
    try {
      await Effect.runPromise(Effect.gen(function* () {
        const rows = yield* api.query('list', { page })
        yield* Effect.tryPromise({
          try: () => files.saveAs(`repositories-${page}.json`, JSON.stringify(rows, null, 2)),
          catch: cause => cause instanceof Error ? cause : new Error('The export failed.'),
        })
      }))
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'The export failed.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <main>
      {result.loading && <p role="status">Loading repositories…</p>}
      {result.error && <p role="alert">{result.error} <button onClick={() => result.refresh()}>Retry</button></p>}
      {result.data?.length === 0 && <p>No repositories on this page.</p>}
      <ul>
        {result.data?.map(repo => (
          <li key={repo.full_name}>{repo.full_name} ({repo.private ? 'private' : 'public'})</li>
        ))}
      </ul>
      <button disabled={exporting || !result.data?.length} onClick={exportPage}>
        {exporting ? 'Exporting…' : 'Export this page'}
      </button>
      {exportError && <p role="alert">{exportError}</p>}
      <button disabled={page === 1 || result.loading} onClick={() => setPage(page - 1)}>Previous</button>
      <button disabled={result.loading || result.data?.length !== 30} onClick={() => setPage(page + 1)}>Next</button>
    </main>
  )
}
