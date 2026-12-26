/**
 * Local development seed: runs one real conversion through the same pipeline
 * and database/storage adapters the worker uses, so the API and UI can be
 * exercised without Redis, R2 or a running worker container.
 *
 * Usage (with DATABASE_URL and local storage env set):
 *   pnpm --filter @whatsapp-sticker/worker seed:local [path-to-gif-or-media]
 *
 * Prints the conversion id, sticker id and delete token as JSON.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadServerConfig } from "@whatsapp-sticker/backend/config";
import { loadRepoEnv } from "@whatsapp-sticker/backend/env";
import { completeConversion, createConversion, createDatabase, markConversionProcessing, markConversionQueued } from "@whatsapp-sticker/backend/db";
import { createDeleteToken } from "@whatsapp-sticker/backend/security";
import { createObjectStorage } from "@whatsapp-sticker/backend/storage";
import {
  SOURCE_FORMAT_INFO,
  detectSourceFormat,
  sourceObjectKey,
  type SourceFormat,
} from "@whatsapp-sticker/shared";
import { getFfmpegBinaries } from "../binaries";
import { runFfmpeg } from "../ffmpeg";
import { convertToSticker } from "../pipeline";

async function loadFixtureBytes(inputPath: string | undefined): Promise<{ bytes: Uint8Array; extension: string }> {
  if (inputPath) {
    const bytes = new Uint8Array(await readFile(inputPath));
    const format = detectSourceFormat(bytes);
    if (!format) throw new Error("The provided file is not a supported animated GIF/APNG/WebM/MP4");
    return { bytes, extension: SOURCE_FORMAT_INFO[format].extension };
  }
  const { ffmpegPath } = getFfmpegBinaries();
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wa-sticker-seed-"));
  try {
    const fixturePath = path.join(tempDir, "fixture.gif");
    const result = await runFfmpeg(
      ffmpegPath,
      [
        "-hide_banner", "-nostdin", "-y", "-v", "error",
        "-f", "lavfi", "-i", "testsrc2=size=160x160:rate=10:duration=2,format=rgb24",
        "-c:v", "gif",
        fixturePath,
      ],
      { timeoutMs: 60_000 },
    );
    if (result.exitCode !== 0) throw new Error(`Could not generate the seed GIF: ${result.stderr.slice(-300)}`);
    return { bytes: new Uint8Array(await readFile(fixturePath)), extension: SOURCE_FORMAT_INFO.gif.extension };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

loadRepoEnv();

async function main(): Promise<void> {
  const config = loadServerConfig(process.env);
  if (config.storage.driver !== "local") {
    throw new Error("seed:local only works with STORAGE_DRIVER=local");
  }
  const binaries = getFfmpegBinaries();
  const storage = createObjectStorage(config.storage);
  const database = createDatabase(config.database.url, { ssl: config.database.ssl, max: 2 });
  const db = database.db;

  try {
    const inputPath = process.argv[2];
    const { bytes, extension } = await loadFixtureBytes(inputPath);
    const format = detectSourceFormat(bytes) as SourceFormat;
    const conversionId = randomUUID();
    const sourceKey = sourceObjectKey(conversionId, extension);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.retention.temporaryAssetHours * 60 * 60 * 1000);

    await storage.putObject({
      key: sourceKey,
      body: bytes,
      contentType: SOURCE_FORMAT_INFO[format].mimeTypes[0] ?? "application/octet-stream",
    });

    await createConversion(db, {
      id: conversionId,
      sourceUrl: null,
      sourcePlatform: "upload",
      sourceKey,
      sourceFormat: format,
      originalSize: bytes.byteLength,
      expiresAt,
      now,
    });
    await markConversionQueued(db, conversionId, now);
    await markConversionProcessing(db, conversionId, now);

    const result = await convertToSticker(
      { conversionId, sourceKey, sourceFormat: format, trimToSeconds: 10 },
      storage,
      { ffmpegPath: binaries.ffmpegPath, ffprobePath: binaries.ffprobePath },
    );
    const completed = await completeConversion(db, conversionId, {
      stickerId: result.stickerId,
      stickerKey: result.stickerKey,
      sizeBytes: result.sizeBytes,
      width: result.width,
      height: result.height,
      durationSeconds: result.durationSeconds,
      frameCount: result.frameCount,
      hasAlpha: result.hasAlpha,
    });
    if (!completed) throw new Error("The seeded conversion could not be completed");

    const deleteToken = createDeleteToken(conversionId, config.security.deleteTokenSecret);
    console.log(
      JSON.stringify(
        {
          conversionId,
          stickerId: result.stickerId,
          deleteToken,
          stickerKey: result.stickerKey,
          sizeBytes: result.sizeBytes,
          durationSeconds: result.durationSeconds,
          frameCount: result.frameCount,
          hasAlpha: result.hasAlpha,
        },
        null,
        2,
      ),
    );
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
