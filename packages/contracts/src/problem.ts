import { z } from 'zod'

export const PROBLEM_CONTENT_TYPE = 'application/problem+json'
const PROBLEM_TYPE_PREFIX = 'urn:solus:problem:'

export const problemFieldErrorSchema = z.object({
  path: z.array(z.string()).meta({ description: 'The place of the value in the request, from the outside in.' }),
  detail: z.string(),
}).meta({ description: 'One value of the request that is not valid.' })
export type ProblemFieldError = z.infer<typeof problemFieldErrorSchema>

export const problemCodeSchema = z.string().meta({ description: 'The stable code of the problem type. Use it to choose what to do.' })

export const problemSchema = z.object({
  type: z.string().meta({ description: 'The URI of the problem type: `urn:solus:problem:` and the code.' }),
  title: z.string().meta({ description: 'A short name of the problem type. It is the same each time the problem occurs.' }),
  status: z.int().min(400).max(599),
  detail: z.string().meta({ description: 'What went wrong this time, for a person.' }),
  code: problemCodeSchema,
  requestId: z.string().optional().meta({ description: 'The id of the request. It is also in the X-Request-Id header.' }),
  errors: z.array(problemFieldErrorSchema).optional().meta({ description: 'The values that are not valid, when the code is `invalid_request`.' }),
}).meta({ description: 'An error, as RFC 9457 problem details.' })
export type Problem = z.infer<typeof problemSchema>

export function problemOf(problem: Omit<Problem, 'type' | 'title'>): Problem {
  const title = problem.code.replaceAll('_', ' ')
  return { type: PROBLEM_TYPE_PREFIX + problem.code, title: title.charAt(0).toUpperCase() + title.slice(1), ...problem }
}

export function problemFieldErrors(issues: readonly z.core.$ZodIssue[]): ProblemFieldError[] {
  return issues.slice(0, 100).map(issue => ({ path: issue.path.map(String), detail: issue.message }))
}

export function parseProblem(body: string): Problem | null {
  try {
    const parsed = problemSchema.safeParse(JSON.parse(body))
    return parsed.success ? parsed.data : null
  } catch { return null }
}
