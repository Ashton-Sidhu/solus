
export function isUsageLimitsCommand(prompt: string): boolean {
  return prompt.trim().toLowerCase() === '/usage-limits'
}
