import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUALITY_LADDER,
  buildEncodeArgs,
  estimateSizeBytesForStep,
  selectNextRungIndex,
  type LadderStep,
  type OversizeAttemptFacts,
} from "./pipeline";

describe("DEFAULT_QUALITY_LADDER", () => {
  it("is ordered from highest to lowest quality and never uses the slowest libwebp method", () => {
    const ladder = DEFAULT_QUALITY_LADDER;
    expect(ladder.length).toBeGreaterThanOrEqual(8);
    for (let index = 1; index < ladder.length; index += 1) {
      const previous = ladder[index - 1]!;
      const current = ladder[index]!;
      expect(current.quality).toBeLessThan(previous.quality);
      expect(current.compressionLevel).toBeLessThanOrEqual(5);
      if (previous.maxFps !== undefined && current.maxFps !== undefined) {
        expect(current.maxFps).toBeLessThanOrEqual(previous.maxFps);
      }
    }
    for (const step of ladder) {
      expect(Number.isInteger(step.quality)).toBe(true);
      expect(step.quality).toBeGreaterThan(0);
      expect(step.quality).toBeLessThanOrEqual(100);
      expect(Number.isInteger(step.compressionLevel)).toBe(true);
      expect(step.compressionLevel).toBeGreaterThanOrEqual(0);
      expect(step.compressionLevel).toBeLessThanOrEqual(5);
    }
  });
});

describe("estimateSizeBytesForStep", () => {
  const facts: OversizeAttemptFacts = {
    sizeBytes: 1_000_000,
    quality: 75,
    compressionLevel: 2,
    effectiveFps: 30,
  };

  it("predicts smaller files for lower quality, lower frame-rate caps and higher compression", () => {
    const same: LadderStep = { quality: 75, compressionLevel: 2 };
    const lowerQuality: LadderStep = { quality: 50, compressionLevel: 2 };
    const fpsCapped: LadderStep = { quality: 75, compressionLevel: 2, maxFps: 20 };
    const moreCompressed: LadderStep = { quality: 75, compressionLevel: 3 };

    expect(estimateSizeBytesForStep(facts, same)).toBeCloseTo(1_000_000, 6);
    expect(estimateSizeBytesForStep(facts, lowerQuality)).toBeCloseTo(1_000_000 * (50 / 75) ** 0.5, 3);
    expect(estimateSizeBytesForStep(facts, fpsCapped)).toBeCloseTo(1_000_000 * (20 / 30) ** 0.75, 3);
    expect(estimateSizeBytesForStep(facts, moreCompressed)).toBeCloseTo(930_000, 3);
  });

  it("does not change the frame-rate factor when the source already runs below the cap", () => {
    const lowFpsFacts: OversizeAttemptFacts = { ...facts, effectiveFps: 10 };
    const capped: LadderStep = { quality: 75, compressionLevel: 2, maxFps: 24 };
    expect(estimateSizeBytesForStep(lowFpsFacts, capped)).toBeCloseTo(1_000_000, 6);
  });

  it("never predicts growth from a frame-rate cap", () => {
    const capped: LadderStep = { quality: 75, compressionLevel: 2, maxFps: 60 };
    expect(estimateSizeBytesForStep(facts, capped)).toBeLessThanOrEqual(1_000_000);
  });
});

describe("selectNextRungIndex", () => {
  const ladder: readonly LadderStep[] = [
    { quality: 75, compressionLevel: 2 },
    { quality: 62, compressionLevel: 2 },
    { quality: 50, compressionLevel: 2 },
    { quality: 40, compressionLevel: 2, maxFps: 24 },
    { quality: 26, compressionLevel: 3, maxFps: 16 },
    { quality: 10, compressionLevel: 3, maxFps: 12 },
  ];

  it("returns ladder.length when the final rung was already tried", () => {
    const facts: OversizeAttemptFacts = { sizeBytes: 600_000, quality: 10, compressionLevel: 3, effectiveFps: 12 };
    expect(selectNextRungIndex(ladder, ladder.length - 1, facts, 512_000)).toBe(ladder.length);
  });

  it("advances one rung when there are no measurements", () => {
    expect(selectNextRungIndex(ladder, 0, null, 512_000)).toBe(1);
    expect(selectNextRungIndex(ladder, 2, null, 512_000)).toBe(3);
  });

  it("advances exactly one rung when the next rung is predicted to fit", () => {
    // With a generous budget the immediate next rung is predicted to fit.
    const facts: OversizeAttemptFacts = { sizeBytes: 800_000, quality: 75, compressionLevel: 2, effectiveFps: 30 };
    expect(selectNextRungIndex(ladder, 0, facts, 1_500_000)).toBe(1);
  });

  it("skips a single rung that is predicted to miss the budget", () => {
    // 800 KB at q75, budget 680 KB (target 714 KB): q62 is predicted at ~724 KB
    // and skipped, q50 at ~653 KB is chosen.
    const facts: OversizeAttemptFacts = { sizeBytes: 800_000, quality: 75, compressionLevel: 2, effectiveFps: 30 };
    expect(selectNextRungIndex(ladder, 0, facts, 680_000)).toBe(2);
  });

  it("skips rungs that the model predicts will still be oversized", () => {
    // 3 MB at q75, 30 fps, budget 512 KB (target 537.6 KB): q62, q50,
    // q40/fps24 and q26/fps16 are all predicted above the target; q10/fps12
    // is predicted around 512 KB and is chosen.
    const facts: OversizeAttemptFacts = { sizeBytes: 3_000_000, quality: 75, compressionLevel: 2, effectiveFps: 30 };
    expect(selectNextRungIndex(ladder, 0, facts, 512_000)).toBe(5);
  });

  it("falls back to the most aggressive rung when nothing is predicted to fit", () => {
    const facts: OversizeAttemptFacts = { sizeBytes: 9_000_000, quality: 75, compressionLevel: 2, effectiveFps: 30 };
    expect(selectNextRungIndex(ladder, 0, facts, 512_000)).toBe(ladder.length - 1);
  });

  it("only ever moves forward, so the ladder always terminates", () => {
    let index = 0;
    let guard = 0;
    while (index < ladder.length && guard < 20) {
      const facts: OversizeAttemptFacts = {
        sizeBytes: 2_000_000,
        quality: ladder[index]!.quality,
        compressionLevel: ladder[index]!.compressionLevel,
        effectiveFps: ladder[index]!.maxFps ?? 30,
      };
      const next = selectNextRungIndex(ladder, index, facts, 512_000);
      expect(next).toBeGreaterThan(index);
      expect(next).toBeLessThanOrEqual(ladder.length);
      index = next;
      guard += 1;
    }
    expect(index).toBe(ladder.length);
  });
});

describe("buildEncodeArgs", () => {
  const base = {
    sourcePath: "/tmp/source.webm",
    outputPath: "/tmp/sticker.webp",
    format: "webm" as const,
    codec: "vp9",
    streamIndex: 0,
    trimSeconds: 10,
    videoFilter: "scale=512:512,crop=512:512,format=yuva420p",
    step: { quality: 75, compressionLevel: 2 },
  };

  function valueAfter(args: string[], flag: string): string | undefined {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  }

  it("forces the external libvpx-vp9 decoder for VP9 WebM so alpha survives", () => {
    const args = buildEncodeArgs(base);
    expect(args.indexOf("-c:v")).toBe(args.indexOf("-i") - 2);
    expect(valueAfter(args, "-c:v")).toBe("libvpx-vp9");
    expect(args[args.indexOf("-i") - 1]).toBe("libvpx-vp9");
  });

  it("forces the external libvpx decoder for VP8 WebM", () => {
    const args = buildEncodeArgs({ ...base, codec: "vp8" });
    expect(args[args.indexOf("-i") - 1]).toBe("libvpx");
  });

  it("does not override decoders for GIF, APNG, MP4 or AV1 WebM", () => {
    for (const variant of [
      { format: "gif" as const, codec: "gif" },
      { format: "apng" as const, codec: "apng" },
      { format: "mp4" as const, codec: "h264" },
      { format: "webm" as const, codec: "av1" },
    ]) {
      const args = buildEncodeArgs({ ...base, ...variant });
      // The only `-c:v` is the output encoder, which appears after the input.
      expect(args.indexOf("-c:v")).toBeGreaterThan(args.indexOf("-i"));
    }
  });

  it("maps only the selected video stream, drops audio/metadata and encodes animated WebP", () => {
    const args = buildEncodeArgs({ ...base, format: "mp4", codec: "h264", streamIndex: 3, trimSeconds: 7.5 });
    expect(valueAfter(args, "-map")).toBe("0:3");
    expect(valueAfter(args, "-t")).toBe("7.500");
    expect(args).toContain("-an");
    expect(args).toContain("-sn");
    expect(args).toContain("-dn");
    expect(valueAfter(args, "-vf")).toBe(base.videoFilter);
    expect(args.slice(args.indexOf("-vf") + 2, args.indexOf("-vf") + 4)).toEqual(["-c:v", "libwebp_anim"]);
    expect(valueAfter(args, "-lossless")).toBe("0");
    expect(valueAfter(args, "-quality")).toBe("75");
    expect(valueAfter(args, "-compression_level")).toBe("2");
    expect(valueAfter(args, "-loop")).toBe("0");
    expect(valueAfter(args, "-f")).toBe("webp");
    expect(args.at(-1)).toBe("/tmp/sticker.webp");
    // Input protocol is restricted to local files and memory is capped.
    expect(valueAfter(args, "-protocol_whitelist")).toBe("file");
    expect(valueAfter(args, "-max_alloc")).toBe(String(256 * 1024 * 1024));
    expect(args).toContain("-nostdin");
  });

  it("places input options before -i and output options after it", () => {
    const args = buildEncodeArgs(base);
    const inputIndex = args.indexOf("-i");
    expect(args.indexOf("-protocol_whitelist")).toBeLessThan(inputIndex);
    expect(args.indexOf("-max_alloc")).toBeLessThan(inputIndex);
    expect(args.indexOf("-t")).toBeGreaterThan(inputIndex);
    expect(args.indexOf("-vf")).toBeGreaterThan(inputIndex);
  });
});
