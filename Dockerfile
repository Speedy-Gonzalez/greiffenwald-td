FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js sim.js net.js sound.js index.html ./
COPY fonts ./fonts
USER node
EXPOSE 8080
HEALTHCHECK CMD wget -qO- "http://127.0.0.1:${PORT:-8080}/health" || exit 1
CMD ["node", "server.js"]
