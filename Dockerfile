# ── Stage 1: Build frontend & server ──
FROM node:26-alpine AS builder
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG APP_VERSION=dev
ENV VITE_APP_VERSION=${APP_VERSION}
RUN npm run build && npm prune --omit=dev && npm cache clean --force

# ── Stage 2: Production image ──
FROM node:26-alpine

# Install su-exec to switch users safely at runtime
RUN apk add --no-cache su-exec

WORKDIR /app

ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}

# Copy package.json (ESM), production deps, built frontend & compiled server
COPY package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

# Create the user 'app' and the /data directory
RUN addgroup -S app && adduser -S app -G app && \
    mkdir -p /data

# Copy and setup entrypoint
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

VOLUME /data
ENV DB_PATH=/data/chargeflow.db
ENV CSV_PATH=/data/chargeflow.csv
ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=96"
ENV PORT=7920
EXPOSE 7920

# Start as root so entrypoint.sh can modify UIDs
USER root

ENTRYPOINT ["/entrypoint.sh"]

CMD ["node", "dist-server/index.js"]