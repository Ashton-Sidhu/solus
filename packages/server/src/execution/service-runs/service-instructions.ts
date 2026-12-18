import { readServiceSession } from '../../data/service-runs/service-run-store'

export function serviceInstructionsText(serviceName: string, instructions: string): string {
  return `${serviceName} is a service outside Solus that starts work in this session. Its standing instructions for this session:\n\n${instructions}`
}

export function runEnvironmentText(names: readonly string[]): string {
  return `The service gives this turn these environment variables: ${names.join(', ')}. Use them by name in commands. Do not print their values and do not write them to a file.`
}

export function serviceInstructionsOf(sessionId: string): string | null {
  const session = readServiceSession(sessionId)
  return session?.instructions ? serviceInstructionsText(session.serviceName, session.instructions) : null
}
