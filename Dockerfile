# 基础镜像可通过 build-arg 换源：国内或校园网拉不动 Docker Hub 时用镜像站，例如
#   docker compose -f docker-compose.lan.yml build \
#     --build-arg NODE_IMAGE=docker.m.daocloud.io/library/node:22-bookworm-slim
ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE}

RUN apt-get update \
  && apt-get install -y --no-install-recommends poppler-utils \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 可选：国内服务器拉 npm 包很慢时，用
#   docker compose -f docker-compose.lan.yml build --build-arg NPM_REGISTRY=https://registry.npmmirror.com
# 默认不覆盖，仍然是官方源。
ARG NPM_REGISTRY=""

COPY package.json package-lock.json ./
RUN if [ -n "$NPM_REGISTRY" ]; then npm config set registry "$NPM_REGISTRY"; fi \
  && npm ci

COPY . .
RUN npx prisma generate && npm run build -- --webpack

ENV NODE_ENV=production
EXPOSE 3000

# The database and uploaded work files are mounted as persistent volumes by
# docker-compose.production.yml. Initializing is idempotent and safe on restart.
CMD ["sh", "-c", "node scripts/init-db.mjs && node scripts/next-with-env-proxy.mjs start"]
