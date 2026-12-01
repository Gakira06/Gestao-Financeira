FROM node:22.21.1-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY schema.sql ./
COPY src ./src
USER node
EXPOSE 3333
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:3333/health || exit 1
CMD ["node", "src/index.js"]
