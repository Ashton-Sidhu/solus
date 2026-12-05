import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'
import { createTV } from 'tailwind-variants'

export const twMergeConfig = {
  extend: {
    classGroups: {
      'font-size': [
        'text-menu',
        'text-workspace-chrome',
        'text-insights-chrome',
        'text-insights-query',
        'text-insights-summary',
        'text-insights-summary-heading',
        'text-chrome-dense',
        'text-chrome-shelf',
        'text-micro',
        'text-review-meta',
        'text-review-file',
        'text-symbol-card-meta',
        'text-symbol-card-code',
        'text-transcript-card',
        'text-transcript-meta',
        'text-sidebar-time',
        'text-conversation-gutter',
        'text-insights-table',
        'text-menu-heading',
        'text-review-control',
        'text-activity-label',
        'text-tool-step',
        'text-description-prose',
        'text-pr-prose-compact',
        'text-footnote',
        'text-caption',
        'text-body',
        'text-h1',
        'text-h2',
        'text-h3',
      ],
      'font-weight': ['font-secondary'],
    },
  },
}

const twMerge = extendTailwindMerge(twMergeConfig)

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const tv = createTV({ twMergeConfig })

export type { VariantProps } from 'tailwind-variants'
