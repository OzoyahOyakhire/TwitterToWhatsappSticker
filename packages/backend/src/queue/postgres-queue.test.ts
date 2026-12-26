import { describe, expect, it } from "vitest";
import { createPostgresConversionQueue, createPostgresExtractionQueue } from "./postgres-queue";

describe("Postgres queue adapters", () => {
  it("accept a valid conversion job without touching a broker", async () => {
    const queue = createPostgresConversionQueue();
    const conversionId = "11111111-1111-4111-8111-111111111111";
    await expect(
      queue.enqueue({
        conversionId,
        sourceKey: `conversions/${conversionId}/source/source.gif`,
        sourceFormat: "gif",
        trimToSeconds: 5,
      }),
    ).resolves.toBe(conversionId);
    // Rows are already skipped by the worker's claim queries once expired.
    await expect(queue.removeJob(conversionId)).resolves.toBe(false);
    await expect(queue.close()).resolves.toBeUndefined();
  });

  it("reject an invalid conversion job payload", async () => {
    const queue = createPostgresConversionQueue();
    await expect(
      queue.enqueue({
        conversionId: "../escape",
        sourceKey: "conversions/x/source/source.gif",
        sourceFormat: "gif",
        trimToSeconds: 5,
      }),
    ).rejects.toThrow();
  });

  it("accept a valid extraction job without touching a broker", async () => {
    const queue = createPostgresExtractionQueue();
    const conversionId = "22222222-2222-4222-8222-222222222222";
    await expect(
      queue.enqueue({ conversionId, url: "https://example.com/animation.gif" }),
    ).resolves.toBe(conversionId);
    await expect(queue.removeJob(conversionId)).resolves.toBe(false);
    await expect(queue.close()).resolves.toBeUndefined();
    await expect(queue.enqueue({ conversionId, url: "x" })).rejects.toThrow();
  });
});
