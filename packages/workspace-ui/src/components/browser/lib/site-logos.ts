import type { BrowserSiteLogo } from '@solus/client-core/browser-start'

export const BROWSER_SITE_LOGOS = {
  apple: 'simple-icons:apple',
  github: 'simple-icons:github',
  google: 'logos:google-icon',
  gitlab: 'logos:gitlab-icon',
  npm: 'logos:npm-icon',
  stackoverflow: 'logos:stackoverflow-icon',
  figma: 'logos:figma',
  vercel: 'simple-icons:vercel',
  openai: 'simple-icons:openai',
  slack: 'logos:slack-icon',
  youtube: 'logos:youtube-icon',
} satisfies Record<BrowserSiteLogo, string>
