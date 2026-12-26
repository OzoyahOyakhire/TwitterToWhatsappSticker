FROM node:22-bookworm-slim

RUN corepack enable
WORKDIR /app

COPY . .
# Full install: the worker runs through tsx (a dev dependency) and
# ffmpeg-static / ffprobe-static download their Linux binaries here.
RUN pnpm install --frozen-lockfile

ENV NODE_ENV=production
CMD ["pnpm", "--filter", "@whatsapp-sticker/worker", "start"]
