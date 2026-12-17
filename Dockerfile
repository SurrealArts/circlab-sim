# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml VERSION ./
RUN pnpm install --frozen-lockfile

COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN pnpm run build \
 && printf '{"status":"ok","name":"CircLab Sim","slug":"circlab","version":"%s"}\n' "$(tr -d '\r\n' < VERSION)" > dist/healthz.json

FROM nginx:1.27-alpine AS runner

ENV PORT=3000
ENV NGINX_ENVSUBST_FILTER="^PORT$"

COPY --from=builder /app/dist /usr/share/nginx/html
COPY docker/nginx.conf.template /etc/nginx/templates/default.conf.template

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1
