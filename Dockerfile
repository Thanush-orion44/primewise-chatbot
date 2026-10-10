FROM node:22-slim AS build
WORKDIR /app
COPY package*.json tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/widget/package.json apps/widget/
RUN npm ci
COPY . .
RUN npm run build -w @pf/server

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production KNOWLEDGE_DIR=/app/knowledge
COPY package*.json ./
COPY apps/server/package.json apps/server/
COPY apps/widget/package.json apps/widget/
RUN npm ci --omit=dev -w @pf/server
COPY --from=build /app/apps/server/dist apps/server/dist
COPY knowledge knowledge
USER node
EXPOSE 8787
HEALTHCHECK CMD node -e "fetch('http://localhost:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/dist/server.js"]
