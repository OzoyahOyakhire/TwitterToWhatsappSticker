import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  transpilePackages: ["@whatsapp-sticker/shared", "@whatsapp-sticker/backend"],
  // Native/driver-heavy server packages stay outside the bundler; Vercel's
  // file tracing includes them from node_modules.
  serverExternalPackages: ["pg", "bullmq", "ioredis"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
