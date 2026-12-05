# syntax=docker/dockerfile:1.7


ARG NODE_VERSION=24.18.0
FROM node:${NODE_VERSION}-bookworm-slim

ENV NODE_ENV=production \
    SOLUS_DATA_DIR=/data \
    SOLUS_LOG_STDOUT=1 \
    PORT=8080


RUN mkdir -p /data /app && chown node:node /data
COPY --link --chown=1000:1000 drizzle /app/drizzle
COPY --link --chown=1000:1000 runtime.js /app/runtime.js

USER node
WORKDIR /app
VOLUME /data
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/_solus/v1/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "/app/runtime.js"]
