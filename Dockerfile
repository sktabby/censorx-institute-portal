# Portal BACKEND image for Cloud Run (project censorx-by-ata).
# Lives at the repo root because this is an npm workspace: the only package-lock.json is here.
# The frontend is NOT in this image; it is built separately and uploaded to Hostinger.

# ---- build ----------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY client/package.json client/package.json
RUN npm ci --workspace server --include-workspace-root=false --no-audit --no-fund
COPY server/ server/
RUN npm run build --workspace server

# ---- runtime --------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY client/package.json client/package.json
RUN npm ci --workspace server --include-workspace-root=false --omit=dev --no-audit --no-fund \
 && npm cache clean --force
COPY --from=build /app/server/dist server/dist
COPY server/assets server/assets

WORKDIR /app/server
USER node
# Cloud Run provides PORT (8080). The app reads it from the environment.
CMD ["node", "dist/src/server.js"]
