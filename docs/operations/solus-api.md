# Run the Solus API

Configure these deployment variables:

| Variable | Meaning |
| --- | --- |
| `SOLUS_API=1` | Start the API service composition |
| `DATABASE_URL` | PostgreSQL database; SQLite is allowed only as an explicit test setting |
| `SOLUS_CLOUD_ISSUER` | Trusted grant issuer |
| `SOLUS_CLOUD_JWKS_URL` | That issuer's public verification keys |
| `SOLUS_API_SIGNING_KEY` | At least 32 random bytes encoded as canonical base64; keep secret and share across replicas |
| `SOLUS_API_SERVICE_ID` | Stable service audience; defaults to the workspace audience |
| `SOLUS_DATA_DIR` | Service-owned data directory |
| `SOLUS_HOST`, `SOLUS_PORT` | Listener address and port |

Cloud and on-premises use the same composition and trust configuration. The
service is not an identity provider: an on-premises issuer must issue the existing
Solus grant contract. Use HTTPS at the deployment boundary. Rotate the shared key
to invalidate API credentials.

HTTP replicas can share credentials, receipts, and PostgreSQL records.
Live event delivery, presence, and the shared-prompt relay are process-local.
Use one service replica for the complete live workspace until a shared event and
relay transport is supplied. Horizontal HTTP reads alone do not solve live
workspace coordination. Rate budgets also apply per replica.
