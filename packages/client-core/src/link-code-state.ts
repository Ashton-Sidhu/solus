import {
  enrollmentTicketStateResponseSchema,
  type EnrollmentTicketStateResponse,
  type HostRegistrationRequest,
} from '@solus/contracts/uplink'

/**
 * Where a link code is, on the account plane that issued it (one-page-onboarding §3.4).
 * No account: the ticket is the proof, so the page that shows the code and the desktop
 * app that opened it both ask with the code alone. Null when the account plane did not
 * answer or refused the code.
 */
export async function readLinkCodeState(
  code: Pick<HostRegistrationRequest, 'ticket' | 'directoryUrl'>,
  fetchImpl: typeof fetch = fetch,
): Promise<EnrollmentTicketStateResponse | null> {
  return postTicket(code.directoryUrl, '/v1/enrollment-tickets/state', { ticket: code.ticket }, fetchImpl)
}

/** The desktop app opened the code: the page that shows it can say so. Answers the code's state, with the account it links to. */
export async function reportLinkCodeOpened(
  code: Pick<HostRegistrationRequest, 'ticket' | 'directoryUrl'>,
  machineName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<EnrollmentTicketStateResponse | null> {
  return postTicket(code.directoryUrl, '/v1/enrollment-tickets/opened', { ticket: code.ticket, machineName: machineName.slice(0, 120) }, fetchImpl)
}

async function postTicket(
  directoryUrl: string,
  path: string,
  body: { ticket: string; machineName?: string },
  fetchImpl: typeof fetch,
): Promise<EnrollmentTicketStateResponse | null> {
  try {
    const response = await fetchImpl(new URL(path, directoryUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) return null
    const parsed = enrollmentTicketStateResponseSchema.safeParse(await response.json().catch(() => null))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
