import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

/**
 * Local development runs the web app from `apps/web`, so Next.js only looks
 * for `.env*` files inside this package. The worker and the CLI scripts read
 * the repository-root `.env`, so load that same file here as well: one root
 * `.env` (or `.env.local`) then configures the web app, the worker, migrations
 * and cleanup alike.
 *
 * Values that are already present in the environment are never overwritten:
 * real shell/CI variables and `apps/web/.env*` files keep precedence.
 */
function loadRepoRootEnv(): void {
  const repoRoot = path.resolve(process.cwd(), "../..");
  if (!existsSync(path.join(repoRoot, "pnpm-workspace.yaml"))) return;

  for (const fileName of [".env.local", ".env"]) {
    const filePath = path.join(repoRoot, fileName);
    if (!existsSync(filePath)) continue;
    let content: string;
    try {
      content = readFileSync(filePath, "utf8");
    } catch {
      continue;
    }
    for (const rawLine of content.split(/\r?\n/)) {
      let line = rawLine.trim();
      if (line === "" || line.startsWith("#")) continue;
      if (line.startsWith("export ")) line = line.slice("export ".length).trim();
      const separator = line.indexOf("=");
      if (separator <= 0) continue;
      const key = line.slice(0, separator).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if (process.env[key] !== undefined) continue;

      const rawValue = line.slice(separator + 1).trim();
      const quote = rawValue[0];
      let value: string;
      if ((quote === '"' || quote === "'") && rawValue.length >= 2 && rawValue.endsWith(quote)) {
        const inner = rawValue.slice(1, -1);
        value =
          quote === '"'
            ? inner
                .replace(/\\n/g, "\n")
                .replace(/\\r/g, "\r")
                .replace(/\\t/g, "\t")
                .replace(/\\"/g, '"')
                .replace(/\\\\/g, "\\")
            : inner;
      } else {
        const comment = rawValue.search(/\s#/);
        value = comment === -1 ? rawValue : rawValue.slice(0, comment).trim();
      }
      process.env[key] = value;
    }
  }
}

loadRepoRootEnv();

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
