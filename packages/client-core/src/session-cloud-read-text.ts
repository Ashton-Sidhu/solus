import type { SessionCloudReadFailure, SessionCloudReadView, SessionTurnDiffView } from './session-cloud-read'



export interface SessionCloudReadText {
  message: string
  detail: string | null
  action: 'show-newer' | 'show-live' | 'retry' | 'sign-in' | null
}

function failureText(failure: SessionCloudReadFailure): SessionCloudReadText {
  switch (failure.cause) {
    case 'connection': return { message: 'Solus lost its connection to Solus Cloud.', detail: null, action: 'retry' }
    case 'sign-in': return { message: 'Sign in to Solus Cloud again to read this conversation.', detail: null, action: 'sign-in' }
    case 'unknown': return { message: 'The conversation could not be read from Solus Cloud.', detail: null, action: 'retry' }
  }
}

export function sessionCloudReadText(view: SessionCloudReadView, hostLabel: string): SessionCloudReadText {
  switch (view.kind) {
    case 'not-signed-in': return { message: `${hostLabel} is offline.`, detail: 'Sign in to read this session from Solus Cloud.', action: null }
    case 'sync-off': return { message: 'Solus Cloud has no copy of this session.', detail: 'It is stored only on the machine that ran it.', action: null }
    case 'not-in-cloud': return { message: 'Solus Cloud has no copy of this session.', detail: 'The machine that ran it has cloud sync off, or has not sent it yet.', action: null }
    case 'loading': return { message: 'Reading the conversation from Solus Cloud', detail: null, action: null }
    case 'error': return failureText(view.failure)
    case 'ready': return { message: 'Read only, from Solus Cloud.', detail: 'Tool output is not available in Solus Cloud.', action: null }
    case 'stale': return view.reason === 'newer-rows'
      ? { message: 'Newer turns are in Solus Cloud.', detail: null, action: 'show-newer' }
      : { message: `${hostLabel} has this session now.`, detail: null, action: 'show-live' }
  }
}

export interface AwayHostCloudRow {
  state: string
  action: 'retry' | 'sign-in' | 'show-newer' | null
}

export interface AwayHostCloudText {
  summary: string
  cloud: AwayHostCloudRow | null
  primary: 'host' | 'cloud'
}

export function awayHostCloudText(view: SessionCloudReadView, hostLabel: string): AwayHostCloudText {
  const failed = 'Solus also couldn\'t load the read-only copy of this conversation.'
  const onlyOnHost = `This conversation is only on ${hostLabel}. It shows again when ${hostLabel} reconnects.`
  switch (view.kind) {
    case 'not-signed-in': return { summary: `This conversation shows again when ${hostLabel} reconnects.`, cloud: null, primary: 'host' }
    case 'loading': return { summary: 'Solus is reading the read-only copy of this conversation.', cloud: { state: 'Reading the read-only copy…', action: null }, primary: 'host' }
    case 'not-in-cloud': return { summary: onlyOnHost, cloud: { state: 'No copy of this conversation for your account', action: null }, primary: 'host' }
    case 'sync-off': return { summary: onlyOnHost, cloud: { state: 'Cloud sync is off for this conversation', action: null }, primary: 'host' }
    case 'ready': return { summary: 'Solus Cloud has a read-only copy of this conversation.', cloud: { state: 'Read only', action: null }, primary: 'host' }
    case 'stale': return { summary: 'Solus Cloud has a newer copy of this conversation.', cloud: { state: 'Newer turns are in Solus Cloud', action: 'show-newer' }, primary: 'cloud' }
    case 'error':
      switch (view.failure.cause) {
        case 'connection': return { summary: failed, cloud: { state: 'Lost the connection · couldn\'t load the read-only copy', action: 'retry' }, primary: 'cloud' }
        case 'sign-in': return { summary: 'Sign in to read the copy of this conversation in Solus Cloud.', cloud: { state: 'Your sign-in expired', action: 'sign-in' }, primary: 'cloud' }
        case 'unknown': return { summary: failed, cloud: { state: 'Couldn\'t load the read-only copy', action: 'retry' }, primary: 'host' }
      }
  }
}

export function sessionTurnDiffText(view: SessionTurnDiffView): string | null {
  switch (view.status) {
    case 'loading': return 'Reading the diff from Solus Cloud'
    case 'error': return 'The diff could not be read from Solus Cloud.'
    case 'no-change': return 'This turn changed no files.'
    case 'not-available': return 'Solus Cloud has no diff of this turn.'
    case 'too-large': return `This turn changed ${view.filesChanged === 1 ? '1 file' : `${view.filesChanged} files`} (+${view.additions} −${view.deletions}). The diff is too large to show from Solus Cloud. Open the session on a machine to see it.`
    case 'available': return null
  }
}
