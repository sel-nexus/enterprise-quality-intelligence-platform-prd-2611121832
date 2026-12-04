FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --include=dev --no-bin-links && node node_modules/prisma/build/index.js generate
COPY tsconfig.json ./
COPY src ./src
RUN node node_modules/typescript/bin/tsc

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* && mkdir -p /app/private-exports && chown node:node /app/private-exports
# Prisma migration CLI and tsx are runtime startup requirements. Retain dev
# dependencies and seed imports in src; pruning breaks the existing entry point.
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/src ./src
COPY --from=build /app/dist ./dist
COPY scripts/runtime.cjs ./scripts/runtime.cjs
USER node
ENV PORT=3001
EXPOSE 3001
CMD ["node", "scripts/runtime.cjs"]
