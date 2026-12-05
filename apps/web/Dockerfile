# Build from the repo root: docker build -f apps/web/Dockerfile .
# The base image digest is pinned so the staging input hash covers it.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS pruner
# The lockfile's turbo version; scripts/staging/shared-defs.test.mjs keeps them equal.
RUN npm i -g turbo@2.11.9
COPY . .
RUN turbo prune @greenroom/web --docker

FROM base AS builder
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
COPY turbo.json tsconfig.base.json ./
# Inlined into the client bundle at build time; prod passes neither, so both are empty.
ARG STAGING
ARG BUILD_SHA
ENV NEXT_PUBLIC_STAGING=$STAGING NEXT_PUBLIC_BUILD_SHA=$BUILD_SHA
RUN --mount=type=cache,id=greenroom-web-next,target=/repo/apps/web/.next/cache pnpm exec turbo run build --filter=@greenroom/web

FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /repo
COPY --from=builder /repo/apps/web/.next/standalone ./
COPY --from=builder /repo/apps/web/.next/static apps/web/.next/static
COPY --from=builder /repo/apps/web/public apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
