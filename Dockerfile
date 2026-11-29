FROM node:22-bookworm-slim

ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl tini \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY . .

# Chaves apenas para o build: em runtime os valores vêm de .env.production.
# Nunca coloque valores padrão aqui — o código vai para um repositório público.
ARG BUILD_ENCRYPTION_KEY
ARG BUILD_APP_SECRET
RUN : "${BUILD_ENCRYPTION_KEY:?Defina BUILD_ENCRYPTION_KEY no compose build args}" \
 && : "${BUILD_APP_SECRET:?Defina BUILD_APP_SECRET no compose build args}"

ENV NODE_ENV=production
RUN DATABASE_URL="file:./build.db" npx prisma generate \
 && DATABASE_URL="file:./build.db" npx prisma db push --skip-generate \
 && DATABASE_URL="file:./build.db" ENCRYPTION_KEY="$BUILD_ENCRYPTION_KEY" APP_SECRET="$BUILD_APP_SECRET" npm run build \
 && rm -f prisma/build.db prisma/build.db-journal \
 && chmod +x /app/docker-entrypoint.sh

EXPOSE 3000

ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker-entrypoint.sh"]
CMD ["npm", "start", "--", "-p", "3000"]
