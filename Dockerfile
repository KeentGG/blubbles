# syntax=docker/dockerfile:1
# Blubbles: the static studio and the animated-export API. The builder compiles
# the engine and the hashed studio bundle; the runtime image keeps only those,
# the resvg native binding and ffmpeg.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    TRUST_PROXY=1 \
    WORK_DIR=/tmp/blubbles

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build /app/package.json ./
# @resvg/resvg-js is a devDependency for the published package but export.mjs
# needs it at runtime. Copy it and its platform binding, nothing else from npm.
COPY --from=build /app/node_modules/@resvg ./node_modules/@resvg
COPY --from=build /app/dist ./dist
COPY --from=build /app/.work/studio-build ./.work/studio-build
COPY server.mjs export.mjs catalog.mjs ./
COPY studio ./studio
COPY scripts/health.mjs ./scripts/health.mjs

RUN groupadd --system app-blubbles \
  && useradd --system --gid app-blubbles --home-dir /app --no-create-home --shell /usr/sbin/nologin app-blubbles \
  && chown -R root:root /app

USER app-blubbles
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "/app/scripts/health.mjs"]
CMD ["node", "server.mjs"]
