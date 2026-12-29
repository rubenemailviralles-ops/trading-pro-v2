# The always-on server: engine and web app in one container.
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/engine/package.json apps/engine/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && rm -rf apps/web/.next/cache && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 WEB_HOST=0.0.0.0 ENGINE_HOST=0.0.0.0 DATA_DIR=/data
COPY --from=build --chown=node:node /app ./
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000 4100
# Healthy means both halves answer: the page server is up and it can reach the engine's port.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "Promise.all([fetch('http://127.0.0.1:3000/login'),fetch('http://127.0.0.1:4100/')]).then(()=>process.exit(0),()=>process.exit(1))"
CMD ["npm", "start"]
