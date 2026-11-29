import { expect, test } from 'bun:test'
import { isHostCredentialTemplate, resolveHostCredentials } from '@solus/server/integrations/host-credentials'

test('references come from the supplied host and are expanded once', async () => {
  const { values, redact } = await resolveHostCredentials([
    ['Authorization', 'Bearer ${env:HOST_TOKEN}'],
    ['X-Context', '${HOST_NAME}/${EMPTY:-default}/${UNSET:-missing}'],
  ], { HOST_TOKEN: 'host-secret-${KEEP}', HOST_NAME: 'remote', EMPTY: '' })
  expect(values).toEqual([
    { name: 'Authorization', value: 'Bearer host-secret-${KEEP}' },
    { name: 'X-Context', value: 'remote/default/missing' },
  ])
  expect(redact('Echo: host-secret-${KEEP}')).toBe('Echo: [redacted]')
  expect(isHostCredentialTemplate('${input:token}')).toBe(false)
  expect(isHostCredentialTemplate('${TOKEN}/${input:token}')).toBe(false)
})

test('missing references fail together with names only', async () => {
  await expect(resolveHostCredentials([['TOKEN', '${HOST_TOKEN}-${MISSING}-${MISSING}-${env:SECOND}']], { HOST_TOKEN: 'super-private' }))
    .rejects.toThrow(/^Set MISSING, SECOND in the environment of the Solus host/)
})
