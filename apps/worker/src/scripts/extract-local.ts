/**
 * CLI entry point for the Redis-free, Postgres-free local extractor.
 *
 *   pnpm --filter @whatsapp-sticker/worker extract:local -- <url> [--out file.webp] [--trim 5] [--json]
 */
import { loadRepoEnv } from "@whatsapp-sticker/backend/env";
import { SOURCE_FORMAT_INFO } from "@whatsapp-sticker/shared";
import {
  EXTRACT_LOCAL_USAGE,
  ExtractLocalError,
  parseExtractLocalArgs,
  runExtractLocal,
} from "../extract-local";

// Pick up the repository-root `.env` (e.g. EXTRACTION_THIRD_PARTY_BASE_URL)
// without overriding variables already set in the shell.
loadRepoEnv();

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseExtractLocalArgs(argv);
  if (!parsed.ok) {
    if (parsed.help) {
      console.log(EXTRACT_LOCAL_USAGE);
      return 0;
    }
    console.error(`${parsed.error}\n\n${EXTRACT_LOCAL_USAGE}`);
    return 2;
  }

  const { args } = parsed;
  try {
    const summary = await runExtractLocal({
      url: args.url,
      ...(args.outPath !== undefined ? { outPath: args.outPath } : {}),
      trimSeconds: args.trimSeconds,
    });
    if (args.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      const source = SOURCE_FORMAT_INFO[summary.sourceFormat];
      console.log(
        `Downloaded: ${source.label} via ${summary.sourcePlatform} (${formatBytes(summary.sourceBytes)})`,
      );
      console.log(
        `Converted:  ${summary.width}x${summary.height} animated WebP, ${formatBytes(summary.sizeBytes)}, ${summary.durationSeconds.toFixed(2)} s, ${summary.frameCount} frames, alpha=${summary.hasAlpha ? "yes" : "no"} (${summary.attempts} attempt${summary.attempts === 1 ? "" : "s"})`,
      );
      console.log(`Saved:      ${summary.outputPath}`);
    }
    return 0;
  } catch (error) {
    if (error instanceof ExtractLocalError) {
      console.error(`${error.code}: ${error.message}`);
      if (error.code === "EXTRACTION_FAILED") {
        console.error(
          "Hint: the third-party downloader is unofficial and can change or rate-limit. Direct media links (GIF/APNG/WebM/MP4 URLs) are tried first and are more reliable.",
        );
      }
      return 1;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
