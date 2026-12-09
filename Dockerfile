# LEGACY / UNSUPPORTED: depends on PostgreSQL, which was removed (see docs/setup/10-vercel-turso-deploy.md).
# Production image: API + built web app, one container. See docs/setup/06-docker.md
FROM node:20-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ARG DB_PROVIDER=postgresql
COPY package*.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN npm ci --ignore-scripts
RUN node apps/api/scripts/use-postgres.mjs ${DB_PROVIDER} \
 && npm run build -w packages/sim-core \
 && npx prisma generate --schema apps/api/prisma/schema.prisma \
 && npm run build -w apps/web \
 && npm run build -w apps/api

FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production SERVE_WEB=true
COPY --from=build /app /app
EXPOSE 4000
WORKDIR /app/apps/api
CMD ["sh", "-c", "npx prisma db push --skip-generate && npx tsx prisma/seed.ts && node dist/server.js"]
