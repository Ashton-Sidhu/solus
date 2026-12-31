export type ThemePageSection = 'picker' | 'editor'

class ThemePageRequest {
  section = $state<ThemePageSection | null>(null)
}

export const themePageRequest = new ThemePageRequest()
