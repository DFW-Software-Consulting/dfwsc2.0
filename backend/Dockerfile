FROM node:24-alpine AS base
WORKDIR /app

FROM base AS builder
ENV NODE_ENV=development
USER root

COPY package*.json ./
RUN npm ci

COPY tsconfig*.json ./
COPY drizzle.config.ts ./drizzle.config.ts
COPY drizzle ./drizzle
COPY src ./src

RUN npm run build:server

# Runtime dependencies are installed and trimmed in their own stage, so nothing
# removed here (npm cache, source maps, type declarations) stays in a layer of
# the final image.
FROM base AS prod-deps
ENV NODE_ENV=production
USER root

COPY package*.json ./
RUN npm ci --omit=dev \
  && find node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -delete

FROM base AS production
ENV NODE_ENV=production
WORKDIR /app
USER root

COPY package*.json ./
COPY --from=prod-deps /app/node_modules ./node_modules

COPY --from=builder /app/build-dist ./dist
COPY --from=builder /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder /app/drizzle ./drizzle

USER node

CMD ["node", "dist/index.js"]
