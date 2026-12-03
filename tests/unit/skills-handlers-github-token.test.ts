import { describe, expect, test } from 'bun:test'
import { githubTokenSchema } from '../../packages/server/src/transport/handlers/skills-handlers'

// A WebSocket client sends JSON. JSON.stringify writes an `undefined` array
// element as `null`, so a web or remote install with no token arrives as null.
// The install must still run.
describe('githubTokenSchema', () => {
  test('reads a missing token sent over JSON as no token', () => {
    const [, , token] = JSON.parse(JSON.stringify(['owner/repo@skill', 'op-1', undefined]))
    expect(githubTokenSchema.parse(token)).toBeUndefined()
  })

  test('keeps a token that the client sent', () => {
    expect(githubTokenSchema.parse('ghp_example')).toBe('ghp_example')
  })

  test('rejects a value that is not a token', () => {
    expect(() => githubTokenSchema.parse(42)).toThrow()
    expect(() => githubTokenSchema.parse('x'.repeat(301))).toThrow()
  })
})
