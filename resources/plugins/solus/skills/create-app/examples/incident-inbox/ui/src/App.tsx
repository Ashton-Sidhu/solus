import { useState } from 'react'
import { Effect } from 'effect'
import { pageClient } from '@solus/app/page'
import type { app } from '../../index'

const api = pageClient<typeof app>()

export default function IncidentInbox() {
  const queue = api.useQuery('queue', {})
  const [pending, setPending] = useState<string>()
  const [failure, setFailure] = useState('')

  async function acknowledge(id: string) {
    setPending(id)
    setFailure('')
    try {
      await Effect.runPromise(api.mutate('acknowledge', { id }))
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not acknowledge the incident.')
    } finally {
      setPending(undefined)
    }
  }

  return (
    <main>
      {queue.loading && <p role="status">Loading incidents…</p>}
      {queue.error && <p role="alert">{queue.error} <button onClick={() => queue.refresh()}>Retry</button></p>}
      {failure && <p role="alert">{failure}</p>}
      {queue.data?.length === 0 && <p>No incidents to acknowledge.</p>}
      <ul>
        {queue.data?.map(incident => (
          <li key={incident.id}>
            {incident.id}: {incident.summary}
            <button disabled={pending !== undefined} onClick={() => acknowledge(incident.id)}>
              {pending === incident.id ? 'Saving…' : 'Acknowledge'}
            </button>
          </li>
        ))}
      </ul>
    </main>
  )
}
