import { readRunSession, readServiceSession } from '../../data/service-runs/service-run-store'

export function runInstructionsText(serviceName: string | null, instructions: string): string {
  return serviceName
    ? `${serviceName} is a service outside Solus that starts work in this session. Its standing instructions for this session:\n\n${instructions}`
    : `The person who starts runs in this session gave these standing instructions for it:\n\n${instructions}`
}

export function runEnvironmentText(names: readonly string[]): string {
  return `The run gives this turn these environment variables: ${names.join(', ')}. Use them by name in commands. Do not print their values and do not write them to a file.`
}

export function serviceInstructionsOf(sessionId: string): string | null {
  const session = readServiceSession(sessionId)
  return session?.instructions ? runInstructionsText(session.serviceName, session.instructions) : null
}

export function personRunInstructionsOf(sessionId: string): string | null {
  const session = readRunSession(sessionId)
  return session?.ownerKey && session.instructions ? runInstructionsText(null, session.instructions) : null
}
