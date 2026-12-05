import { z } from 'zod'
import bundledRelease from './atlassian-cli-release.json'


export const cliVersionSchema = z.string().regex(/^\d+(?:\.\d+){1,3}$/)

export const atlassianCliReleaseSchema = z.object({
  version: cliVersionSchema,
  minimumSolus: cliVersionSchema,
}).strict()
export type AtlassianCliRelease = z.infer<typeof atlassianCliReleaseSchema>

export const BUNDLED_ATLASSIAN_CLI_RELEASE: AtlassianCliRelease = atlassianCliReleaseSchema.parse(bundledRelease)

export function compareCliVersions(a: string, b: string): number {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}
