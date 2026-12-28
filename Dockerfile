FROM node:22-bookworm-slim

# Install pnpm directly: corepack can fail or hang on its download prompt in
# non-interactive container builds (stale signature keys, no TTY).
RUN npm install --global pnpm@10.28.2

WORKDIR /app

COPY . .
# Full install: the worker runs through tsx (a dev dependency) and
# ffmpeg-static / ffprobe-static download their Linux binaries here.
RUN pnpm install --frozen-lockfile

ENV NODE_ENV=production
CMD ["pnpm", "--filter", "@whatsapp-sticker/worker", "start"]
