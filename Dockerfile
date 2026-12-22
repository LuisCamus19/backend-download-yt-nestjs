# Etapa 1: compilación de TypeScript
FROM node:20-alpine AS builder

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Etapa 2: imagen final liviana y sin root
FROM node:20-alpine

RUN apk add --no-cache python3 ffmpeg curl && \
    ln -sf python3 /usr/bin/python && \
    curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp && \
    chmod a+rx /usr/local/bin/yt-dlp

COPY --from=denoland/deno:bin-2.1.4 /deno /usr/local/bin/deno

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder --chown=node:node /usr/src/app/dist ./dist

ENV NODE_ENV=production
USER node

EXPOSE 3000
CMD ["node", "dist/main.js"]
