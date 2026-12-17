# Abhängigkeiten nativ auf der Build-Maschine installieren und dabei gezielt
# die Pakete der Zielplattform holen (sharp bringt fertige Binärdateien mit).
# So muss Node beim arm64-Build nicht im Emulator (QEMU) laufen – dort stürzt
# es mit "Illegal instruction" ab.
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
ARG TARGETARCH
WORKDIR /app
COPY package.json package-lock.json ./
RUN case "$TARGETARCH" in amd64) CPU=x64 ;; arm64) CPU=arm64 ;; *) echo "Nicht unterstützt: $TARGETARCH" >&2; exit 1 ;; esac \
 && npm ci --omit=dev --os=linux --cpu="$CPU" --libc=musl --no-audit --no-fund \
 && npm cache clean --force

FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY src ./src
COPY views ./views
COPY public ./public

# Upload-Ordner für Fotos (als Volume eingebunden)
RUN mkdir -p /data/uploads && chown node:node /data/uploads

USER node
EXPOSE 8098

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-8098}/healthz" || exit 1

CMD ["node", "src/server.js"]
