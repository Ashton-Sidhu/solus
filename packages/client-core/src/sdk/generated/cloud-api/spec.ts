/**
 * The security schemes from the spec by name. A generated call sends one of them to the `auth` resolver.
 */
export const securitySchemes = { oauth: { type: 'oauth2', flows: { authorizationCode: { authorizationUrl: 'https://app.solus.sh/api/auth/oauth2/authorize', tokenUrl: 'https://app.solus.sh/api/auth/oauth2/token', refreshUrl: 'https://app.solus.sh/api/auth/oauth2/token' } } }, session: { type: 'apiKey', name: '__Host-solus.session_token', in: 'cookie' }, delegated: { type: 'http', scheme: 'bearer' }, hostControl: { type: 'http', scheme: 'bearer' }, serviceToken: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://app.solus.sh/api/auth/oauth2/token' } } } } as const
