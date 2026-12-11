/**
 * The security schemes from the spec by name. A generated call sends one of them to the `auth` resolver.
 */
export const securitySchemes = { oauth: { type: 'oauth2', flows: { authorizationCode: { authorizationUrl: 'https://app.solus.sh/api/auth/oauth2/authorize', tokenUrl: 'https://app.solus.sh/api/auth/oauth2/token', refreshUrl: 'https://app.solus.sh/api/auth/oauth2/token' } } }, bearer: { type: 'http', scheme: 'bearer' } } as const
