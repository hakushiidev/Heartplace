FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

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
