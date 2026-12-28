# Phase F.5: API Dockerfile（dev + prod 同 image，build 階段不同）
# Multi-stage build to keep prod image lean
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@11.5.2 --activate
WORKDIR /app

# ─── deps stage：只裝 node_modules，cache 友善 ──
FROM base AS deps
# A Render preview consumes the same tested source as the web build.
# A read-only context mount keeps the frontend and test inputs out of all image layers.
ARG RENDER_GIT_BRANCH
ARG RENDER_SERVICE_ID
ARG QW_TEST_PROJECT_REF
RUN --mount=type=bind,target=/source,readonly \
    if [ "$RENDER_GIT_BRANCH" = "codex/repair-local-surveys" ] || [ "$RENDER_SERVICE_ID" = "srv-dcigej4ipgvc7391fb30" ] || [ -n "$QW_TEST_PROJECT_REF" ]; then node /source/scripts/preview-gate.mjs check; fi
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY packages/shared-types/package.json ./packages/shared-types/package.json
COPY packages/report-generator/package.json ./packages/report-generator/package.json
RUN pnpm install --frozen-lockfile

# Use the same lock and local store as the build. A separate workspace keeps
# compiler tooling and host-side package links out of the runtime image.
FROM deps AS runtime-deps
WORKDIR /runtime
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY packages/shared-types/package.json ./packages/shared-types/package.json
COPY packages/report-generator/package.json ./packages/report-generator/package.json
RUN pnpm install --prod --offline --frozen-lockfile --ignore-scripts
COPY packages/shared-types ./packages/shared-types
COPY packages/report-generator ./packages/report-generator

# ─── builder stage：編譯 NestJS + workspace packages ──
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=deps /app/packages/shared-types/node_modules ./packages/shared-types/node_modules
COPY --from=deps /app/packages/report-generator/node_modules ./packages/report-generator/node_modules
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/shared-types ./packages/shared-types
COPY packages/report-generator ./packages/report-generator
COPY apps/api ./apps/api
RUN pnpm --filter api build

# Render passes service env as build args. Initdb needs more than 512 MiB.
# Only prepare an empty cluster for the disposable preview, never include user data.
ARG USE_PG_MEM
RUN if [ "$USE_PG_MEM" = "true" ]; then cd apps/api && node -e "const { PGlite } = require('@electric-sql/pglite'); const db = new PGlite('./dist/preview-empty'); db.waitReady.then(() => db.close())"; fi

# Restrictive source modes (0600) must not prevent the non-root runtime check.
# Only these two scripts are mounted during the check. Neither ships in the image.
FROM scratch AS runner-audit
COPY --chmod=0444 scripts/audit-api-runner.mjs scripts/audit-runtime.mjs /

# ─── runner stage：lean runtime ──
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ARG QW_BACKED_UP_DB
ENV QW_BACKED_UP_DB=$QW_BACKED_UP_DB
ARG QW_CLOSED_BETA=0
ENV QW_CLOSED_BETA=$QW_CLOSED_BETA
# Run as non-root to reduce blast radius of any runtime exploit
RUN addgroup -g 1001 -S nodejs && adduser -S nestjs -u 1001
COPY --from=runtime-deps --chown=nestjs:nodejs /runtime/node_modules ./node_modules
COPY --from=runtime-deps --chown=nestjs:nodejs /runtime/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder --chown=nestjs:nodejs /app/apps/api/dist ./apps/api/dist
# 開機 schema 對齊腳本（startup-schema-align 在 runtime 讀取，根治 Neon schema drift）
COPY --from=builder --chown=nestjs:nodejs /app/apps/api/scripts ./apps/api/scripts
# 中文字型（PDF 報表用，避免亂碼）
COPY --from=builder --chown=nestjs:nodejs /app/apps/api/assets ./apps/api/assets
COPY --from=runtime-deps --chown=nestjs:nodejs /runtime/packages ./packages
COPY --from=builder --chown=nestjs:nodejs /app/apps/api/package.json ./apps/api/package.json
WORKDIR /app/apps/api
USER nestjs
RUN --mount=type=bind,from=runner-audit,target=/audit,readonly node /audit/audit-api-runner.mjs
# Render injects PORT env var; app reads process.env.PORT (fallback 3001)
EXPOSE ${PORT:-3001}
CMD ["node", "dist/main.js"]
