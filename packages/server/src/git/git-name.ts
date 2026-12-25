import { z } from 'zod'

/** Git reads a value that starts with "-" as an option wherever it stands, and some options write files or run commands. */
export const gitNameSchema = z.string().regex(/^(?!-)/, 'A branch or commit name cannot start with "-".')

export function gitName(name: string): string {
  if (!gitNameSchema.safeParse(name).success) throw new Error(`"${name}" is not a branch or commit name.`)
  return name
}
