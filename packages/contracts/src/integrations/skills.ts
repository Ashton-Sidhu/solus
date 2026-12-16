export interface IntegrationSkill {
  integrationId: string
  command: string
  uri: string
  description: string
}

export function skillCommandLine(skill: IntegrationSkill): string {
  return `${skill.command} <${skill.uri}>`
}
