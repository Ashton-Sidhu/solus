import { describe, expect, test } from 'bun:test'
import { docProviderLogo } from '@solus/workspace-ui/components/work/lib/work-publish'

describe('document provider logos', () => {
  test('uses the upstream product logo instead of a generic cloud mark', () => {
    expect(docProviderLogo('gdrive')).toBe('logos:google-drive')
    expect(docProviderLogo('confluence')).toBe('logos:confluence')
  })
})
