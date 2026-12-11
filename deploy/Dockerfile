# legaCrypt API host: the BUILD_TARGET=api build, as a standalone Node server.
# Built and run by deploy/docker-compose.yml (docs/deploy.md).

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN BUILD_TARGET=api STANDALONE=1 npx next build

FROM node:22-bookworm-slim
WORKDIR /app
# NEXT_MANUAL_SIG_HANDLE: only legaCrypt handles SIGTERM, so the last database
# write finishes before the process exits (lib/persistence/postgres.ts).
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_MANUAL_SIG_HANDLE=true
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# SIGTERM reaches node directly: the last database write runs before exit.
CMD ["node", "server.js"]
