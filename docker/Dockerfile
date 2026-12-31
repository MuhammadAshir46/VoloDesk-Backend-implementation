# docker/Dockerfile — Phase 13 multi-service image for FYP backend
# Decision D1: Runtime via tsx (no compiled dist/ — workers in-process in server.ts)
# Decision D3: env.ts allows plain redis:// in prod via REDIS_ALLOW_PLAIN_IN_PROD
# Note: src/routes/v1.ts:4 uses `@/modules/users/index.js` — tsx resolves
#       via tsconfig paths; no build step required.

FROM node:24-alpine AS base

WORKDIR /app

# Prisma needs openssl at runtime on Alpine
RUN apk add --no-cache openssl

# Install all deps (dev + prod) — tsx + prisma CLI needed at runtime for FYP scope
COPY package.json package-lock.json ./
RUN npm ci

# Prisma client generation — from schema.prisma
COPY prisma ./prisma
RUN npx prisma generate

# Copy application source
COPY tsconfig.json ./
COPY shared ./shared
COPY src ./src

# Create uploads dir (mounted as volume at runtime — RW per B1)
RUN mkdir -p /app/uploads

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
RUN chown -R appuser:appgroup /app
USER appuser

# Backend listens here
EXPOSE 3000

# Runtime: tsx server (workers + socket.io + routes all in-process per D1)
CMD ["npx", "tsx", "src/server.ts"]
