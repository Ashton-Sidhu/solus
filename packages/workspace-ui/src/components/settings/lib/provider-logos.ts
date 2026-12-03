/**
 * Brand marks for the accounts on the Integrations page.
 *
 * GitHub publishes a monochrome mark, so the `simple-icons:` glyph is used and
 * inherits the current text colour — it holds in both themes and on a filled
 * button, which the fixed-fill `logos:` variant does not. Atlassian owns a
 * colour, so it keeps the full-colour `logos:` mark: the corporate mark, because
 * one grant covers the whole site.
 */
export const PROVIDER_LOGOS = {
  github: 'simple-icons:github',
  atlassian: 'logos:atlassian',
  linear: 'simple-icons:linear',
} as const

/** Registered in the build-time Iconify subset so these render offline. */
export const PROVIDER_LOGO_NAMES: string[] = Object.values(PROVIDER_LOGOS)
