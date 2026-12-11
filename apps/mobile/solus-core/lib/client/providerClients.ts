import type { ProviderIcon } from './provider-core/client'

const openRouterIcon: ProviderIcon = {
  viewBox: '0 0 1024 730',
  fill: { light: '#03080A', dark: '#FCFCFE' },
  paths: [
    {
      d: 'M795.893 0C915.776 0 1012.95 97.9963 1012.95 218.88C1012.95 339.764 915.776 437.76 795.893 437.76L1011.2 654.869C1038.55 682.447 1019.18 729.6 980.504 729.6H361.77C161.97 729.6 0 566.273 0 364.8C0 163.327 161.97 0 361.77 0L795.893 0ZM361.77 145.92C241.89 145.92 144.708 243.916 144.708 364.8C144.708 485.684 241.89 583.68 361.77 583.68C481.649 583.68 578.831 485.684 578.831 364.8C578.831 243.916 481.649 145.92 361.77 145.92Z',
    },
  ],
}

const openCodeIcon: ProviderIcon = {
  viewBox: '0 0 32 40',
  fill: { light: '#211E1E', dark: '#F1ECEC' },
  paths: [
    { d: 'M24 32H8V16H24V32Z', fill: { light: '#CFCECD', dark: '#4B4646' } },
    { d: 'M24 8H8V32H24V8ZM32 40H0V0H32V40Z' },
  ],
}

const PROVIDER_ICONS = new Map<string, ProviderIcon>([
  ['openrouter', openRouterIcon],
  ['opencode', openCodeIcon],
])


export function providerIconOf(driver: string | null | undefined): ProviderIcon | undefined {
  return driver ? PROVIDER_ICONS.get(driver) : undefined
}

