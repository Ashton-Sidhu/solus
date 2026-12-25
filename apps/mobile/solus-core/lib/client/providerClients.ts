import type { ProviderIcon } from './provider-core/client'

const openCodeIcon: ProviderIcon = {
  viewBox: '0 0 32 40',
  fill: { light: '#211E1E', dark: '#F1ECEC' },
  paths: [
    { d: 'M24 32H8V16H24V32Z', fill: { light: '#CFCECD', dark: '#4B4646' } },
    { d: 'M24 8H8V32H24V8ZM32 40H0V0H32V40Z' },
  ],
}

const PROVIDER_ICONS = new Map<string, ProviderIcon>([
  ['opencode', openCodeIcon],
])


export function providerIconOf(driver: string | null | undefined): ProviderIcon | undefined {
  return driver ? PROVIDER_ICONS.get(driver) : undefined
}

