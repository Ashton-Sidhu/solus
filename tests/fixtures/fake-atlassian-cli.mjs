// A stand-in for the Atlassian CLI binary in unit tests. The first argument
// picks what it does; each answer has the shape the real `twg` 1.4.8 gives.
import { appendFileSync, writeFileSync } from 'node:fs'

const [mode, ...rest] = process.argv.slice(2)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

switch (mode) {
  case 'data':
    process.stdout.write(JSON.stringify({ apiVersion: 'v2', command: 'user.get', data: { email: 'ada@example.com' } }))
    break
  case 'auth-required':
    process.stdout.write(JSON.stringify({ ok: false, error: { code: 'AUTH_REQUIRED', kind: 'twg', statusCode: 401, message: 'authentication required. No valid credentials found.' } }))
    process.stderr.write('Error: authentication required. No valid credentials found.\n')
    process.exitCode = 77
    break
  case 'usage':
    process.stderr.write(`error: unknown command 'nosuch'\n(Running twg 1.4.8 at ${process.argv[1]}. If a skill or doc expects this command, this CLI may be stale: run 'twg doctor'.)\n`)
    process.exitCode = 1
    break
  case 'not-json':
    process.stdout.write('Signed in.\n')
    break
  case 'environment':
    process.stdout.write(JSON.stringify(process.env))
    break
  case 'arguments':
    process.stdout.write(JSON.stringify(rest))
    break
  case 'hang':
    // Writes its PID so the test can see that the process is gone.
    writeFileSync(rest[0], String(process.pid))
    setInterval(() => {}, 1000)
    break
  case 'too-much':
    process.stdout.write('x'.repeat(6 * 1024 * 1024))
    break
  case 'slow':
    appendFileSync(rest[0], `start ${rest[1]}\n`)
    await sleep(150)
    appendFileSync(rest[0], `end ${rest[1]}\n`)
    process.stdout.write('{}')
    break
  default:
    process.stderr.write(`fake-atlassian-cli: unknown mode ${mode}\n`)
    process.exitCode = 2
}
