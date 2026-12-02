import { z } from 'zod'
import bundledRelease from './atlassian-cli-release.json'

/**
 * The version of the Atlassian CLI that Solus was tested with
 * (docs/plans/atlassian-cli-server.md §16). The file on `main` is the
 * published one: a host reads it each day, so a newer CLI reaches every host
 * by a merge, not by a build. A host uses it only when its own Solus is not
 * older than `minimumSolus`, because the sign-in reads the CLI's screen text
 * and an older Solus was not tested with that CLI.
 */

/** Dotted numbers, such as `1.4.8`. The value becomes part of a download address and of a folder name. */
export const cliVersionSchema = z.string().regex(/^\d+(?:\.\d+){1,3}$/)

export const atlassianCliReleaseSchema = z.object({
  version: cliVersionSchema,
  minimumSolus: cliVersionSchema,
}).strict()
export type AtlassianCliRelease = z.infer<typeof atlassianCliReleaseSchema>

/** The copy this build shipped with: the version this build was tested with. */
export const BUNDLED_ATLASSIAN_CLI_RELEASE: AtlassianCliRelease = atlassianCliReleaseSchema.parse(bundledRelease)

/** Negative when `a` is older than `b`, zero when they are the same, positive when `a` is newer. */
export function compareCliVersions(a: string, b: string): number {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}
