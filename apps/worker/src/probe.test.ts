import { describe, expect, it } from "vitest";
import { UnsupportedFormatError, WorkerError } from "./errors";
import {
  parseFps,
  parseProbeJson,
  pixelFormatHasAlpha,
  summarizeProbe,
  type ProbeFormat,
  type ProbeResult,
  type ProbeStream,
} from "./probe";

function stream(overrides: Partial<ProbeStream> = {}): ProbeStream {
  return { attachedPic: false, tags: {}, ...overrides };
}

function probe(streams: ProbeStream[], format: Partial<ProbeFormat> = {}): ProbeResult {
  return { streams, format: { tags: {}, ...format } };
}

function captureError(fn: () => unknown): WorkerError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(WorkerError);
    return error as WorkerError;
  }
  throw new Error("Expected the function to throw");
}

describe("parseFps", () => {
  it("parses FFmpeg rationals and plain numbers", () => {
    expect(parseFps("30/1")).toBe(30);
    expect(parseFps("30000/1001")).toBeCloseTo(29.97, 2);
    expect(parseFps(" 24 ")).toBe(24);
  });

  it("rejects zero, negative, malformed and missing rates", () => {
    expect(parseFps("0/0")).toBeUndefined();
    expect(parseFps("0/1")).toBeUndefined();
    expect(parseFps("-30/1")).toBeUndefined();
    expect(parseFps("1/0")).toBeUndefined();
    expect(parseFps("30/1/2")).toBeUndefined();
    expect(parseFps("abc")).toBeUndefined();
    expect(parseFps("")).toBeUndefined();
    expect(parseFps(undefined)).toBeUndefined();
    expect(parseFps(null)).toBeUndefined();
  });
});

describe("pixelFormatHasAlpha", () => {
  it("recognises alpha-capable pixel formats", () => {
    for (const format of ["yuva420p", "yuva444p10le", "rgba", "bgra", "argb", "abgr", "gbrap", "ya8", "ayuv"]) {
      expect(pixelFormatHasAlpha(format), format).toBe(true);
    }
  });

  it("does not treat opaque formats as alpha-capable", () => {
    for (const format of ["yuv420p", "yuv420p10le", "nv12", "rgb24", "pal8", "gray"]) {
      expect(pixelFormatHasAlpha(format), format).toBe(false);
    }
    expect(pixelFormatHasAlpha(undefined)).toBe(false);
    expect(pixelFormatHasAlpha("")).toBe(false);
  });
});

describe("parseProbeJson", () => {
  it("parses real ffprobe output and normalises tag names", () => {
    const raw = JSON.stringify({
      streams: [
        {
          index: 0,
          codec_name: "vp9",
          codec_type: "video",
          width: 512,
          height: 512,
          pix_fmt: "yuv420p",
          avg_frame_rate: "15/1",
          r_frame_rate: "15/1",
          nb_read_packets: "30",
          disposition: { attached_pic: 0 },
          tags: { ALPHA_MODE: "1", handler_name: "VideoHandler" },
        },
        { index: 1, codec_name: "aac", codec_type: "audio" },
      ],
      format: { format_name: "matroska,webm", duration: "2.000000", size: "2433", tags: { encoder: "Lavf" } },
    });
    const parsed = parseProbeJson(raw);

    expect(parsed.streams).toHaveLength(2);
    expect(parsed.streams[0]).toMatchObject({
      index: 0,
      codecName: "vp9",
      codecType: "video",
      pixelFormat: "yuv420p",
      avgFrameRate: "15/1",
      nbReadPackets: 30,
      attachedPic: false,
      tags: { alpha_mode: "1", handler_name: "VideoHandler" },
    });
    expect(parsed.streams[1]).toMatchObject({ index: 1, codecName: "aac", codecType: "audio", attachedPic: false });
    expect(parsed.format).toMatchObject({
      formatName: "matroska,webm",
      durationSeconds: 2,
      sizeBytes: 2433,
      tags: { encoder: "Lavf" },
    });
  });

  it("tolerates missing, null and malformed members", () => {
    const parsed = parseProbeJson(
      JSON.stringify({
        streams: [
          null,
          "not-an-object",
          { codec_type: "video", index: "2", disposition: { attached_pic: "1" }, duration: "1.5" },
          { index: "x", width: "wide", nb_read_packets: "not-a-number" },
        ],
      }),
    );

    expect(parsed.streams).toHaveLength(2);
    expect(parsed.streams[0]).toMatchObject({
      index: 2,
      attachedPic: true,
      durationSeconds: 1.5,
    });
    expect(parsed.streams[1]?.index).toBeUndefined();
    expect(parsed.streams[1]?.width).toBeUndefined();
    expect(parsed.streams[1]?.nbReadPackets).toBeUndefined();
    expect(parsed.format).toEqual({
      formatName: undefined,
      durationSeconds: undefined,
      sizeBytes: undefined,
      tags: {},
    });
  });

  it("accepts an empty object", () => {
    expect(parseProbeJson("{}")).toEqual({
      streams: [],
      format: { formatName: undefined, durationSeconds: undefined, sizeBytes: undefined, tags: {} },
    });
  });

  it("throws UNSUPPORTED_FORMAT for invalid JSON or a non-object root", () => {
    const invalid = captureError(() => parseProbeJson("not json"));
    expect(invalid).toBeInstanceOf(UnsupportedFormatError);
    expect(invalid.code).toBe("UNSUPPORTED_FORMAT");

    expect(captureError(() => parseProbeJson("[]")).code).toBe("UNSUPPORTED_FORMAT");
    expect(captureError(() => parseProbeJson("null")).code).toBe("UNSUPPORTED_FORMAT");
  });
});

describe("summarizeProbe", () => {
  const mp4 = probe(
    [
      stream({
        index: 0,
        codecName: "h264",
        codecType: "video",
        width: 720,
        height: 1280,
        pixelFormat: "yuv420p",
        avgFrameRate: "30/1",
        rFrameRate: "30/1",
        nbReadPackets: 120,
      }),
      stream({ index: 1, codecName: "aac", codecType: "audio" }),
    ],
    { formatName: "mov,mp4,m4a,3gp,3g2,mj2", durationSeconds: 4 },
  );

  it("summarises an opaque MP4 with audio", () => {
    expect(summarizeProbe(mp4, "mp4")).toEqual({
      format: "mp4",
      containerFormat: "mov,mp4,m4a,3gp,3g2,mj2",
      streamIndex: 0,
      codec: "h264",
      width: 720,
      height: 1280,
      pixelFormat: "yuv420p",
      fps: 30,
      durationSeconds: 4,
      frameCount: 120,
      explicitAlpha: false,
      alphaRequired: false,
      encodeWithAlpha: false,
      hasAudio: true,
    });
  });

  it("treats an alpha pixel format on a video stream as a real alpha signal", () => {
    const alphaMp4 = probe(
      [
        stream({
          index: 0,
          codecName: "h264",
          codecType: "video",
          pixelFormat: "yuva420p",
          avgFrameRate: "30/1",
          nbReadPackets: 60,
        }),
      ],
      { formatName: "mov,mp4,m4a,3gp,3g2,mj2", durationSeconds: 2 },
    );
    const summary = summarizeProbe(alphaMp4, "mp4");
    expect(summary.explicitAlpha).toBe(false);
    expect(summary.alphaRequired).toBe(true);
    expect(summary.encodeWithAlpha).toBe(true);
  });

  it("skips cover art attached to the video stream", () => {
    const withCover = probe(
      [
        stream({ index: 0, codecName: "mjpeg", codecType: "video", attachedPic: true, width: 600, height: 600 }),
        stream({
          index: 2,
          codecName: "h264",
          codecType: "video",
          pixelFormat: "yuv420p",
          avgFrameRate: "30/1",
          nbReadPackets: 60,
        }),
      ],
      { formatName: "mov,mp4,m4a,3gp,3g2,mj2", durationSeconds: 2 },
    );
    const summary = summarizeProbe(withCover, "mp4");
    expect(summary.streamIndex).toBe(2);
    expect(summary.codec).toBe("h264");
  });

  it("detects explicit WebM alpha even when the pixel format looks opaque", () => {
    const webm = probe(
      [
        stream({
          index: 0,
          codecName: "vp9",
          codecType: "video",
          pixelFormat: "yuv420p",
          avgFrameRate: "15/1",
          nbReadPackets: 30,
          tags: { alpha_mode: "1" },
        }),
      ],
      { formatName: "matroska,webm", durationSeconds: 2 },
    );
    const summary = summarizeProbe(webm, "webm");
    expect(summary.explicitAlpha).toBe(true);
    expect(summary.alphaRequired).toBe(true);
    expect(summary.encodeWithAlpha).toBe(true);
  });

  it("does not claim alpha for an opaque VP8 WebM", () => {
    const webm = probe(
      [
        stream({
          index: 0,
          codecName: "vp8",
          codecType: "video",
          pixelFormat: "yuv420p",
          avgFrameRate: "15/1",
          nbReadPackets: 30,
        }),
      ],
      { formatName: "matroska,webm", durationSeconds: 2 },
    );
    const summary = summarizeProbe(webm, "webm");
    expect(summary.explicitAlpha).toBe(false);
    expect(summary.alphaRequired).toBe(false);
    expect(summary.encodeWithAlpha).toBe(false);
  });

  it("derives GIF duration from packet count and frame rate", () => {
    const gif = probe(
      [
        stream({
          index: 0,
          codecName: "gif",
          codecType: "video",
          pixelFormat: "bgra",
          avgFrameRate: "12/1",
          nbReadPackets: 24,
        }),
      ],
      { formatName: "gif" },
    );
    const summary = summarizeProbe(gif, "gif");
    expect(summary.durationSeconds).toBe(2);
    expect(summary.fps).toBe(12);
    expect(summary.frameCount).toBe(24);
    // GIF always decodes to BGRA, so alpha is encoded but not structurally required.
    expect(summary.alphaRequired).toBe(false);
    expect(summary.encodeWithAlpha).toBe(true);
  });

  it("derives APNG duration from packet count and frame rate and keeps alpha encoding on", () => {
    const apng = probe(
      [
        stream({
          index: 0,
          codecName: "apng",
          codecType: "video",
          pixelFormat: "rgb24",
          avgFrameRate: "15/1",
          nbReadPackets: 30,
        }),
      ],
      { formatName: "apng" },
    );
    const summary = summarizeProbe(apng, "apng");
    expect(summary.durationSeconds).toBe(2);
    expect(summary.explicitAlpha).toBe(false);
    expect(summary.alphaRequired).toBe(false);
    expect(summary.encodeWithAlpha).toBe(true);
  });

  it("falls back to the stream duration and then to packet count over fps", () => {
    const withStreamDuration = probe(
      [
        stream({
          codecName: "h264",
          codecType: "video",
          avgFrameRate: "15/1",
          nbReadPackets: 30,
          durationSeconds: 1.5,
        }),
      ],
      { formatName: "mp4", durationSeconds: 0 },
    );
    expect(summarizeProbe(withStreamDuration, "mp4").durationSeconds).toBe(1.5);

    const withFpsOnly = probe(
      [stream({ codecName: "h264", codecType: "video", rFrameRate: "30/1", nbReadPackets: 90 })],
      { formatName: "mp4" },
    );
    expect(summarizeProbe(withFpsOnly, "mp4").durationSeconds).toBe(3);
  });

  it("uses nb_frames when packet counting is unavailable", () => {
    const withNbFrames = probe(
      [stream({ codecName: "h264", codecType: "video", avgFrameRate: "10/1", nbFrames: 20 })],
      { formatName: "mp4", durationSeconds: 2 },
    );
    expect(summarizeProbe(withNbFrames, "mp4").frameCount).toBe(20);
  });

  it("rejects a single-frame source as NOT_ANIMATED", () => {
    const staticGif = probe(
      [stream({ codecName: "gif", codecType: "video", avgFrameRate: "0/0", nbReadPackets: 1 })],
      { formatName: "gif" },
    );
    const error = captureError(() => summarizeProbe(staticGif, "gif"));
    expect(error.code).toBe("NOT_ANIMATED");
    expect(error.details).toEqual({ frameCount: 1 });
  });

  it("rejects sources without a real video stream", () => {
    const audioOnly = probe([stream({ index: 0, codecName: "aac", codecType: "audio" })], {
      formatName: "mov,mp4,m4a,3gp,3g2,mj2",
      durationSeconds: 1,
    });
    expect(captureError(() => summarizeProbe(audioOnly, "mp4")).code).toBe("UNSUPPORTED_FORMAT");

    const coverOnly = probe([stream({ index: 0, codecName: "mjpeg", codecType: "video", attachedPic: true })], {
      formatName: "mp4",
      durationSeconds: 1,
    });
    expect(captureError(() => summarizeProbe(coverOnly, "mp4")).code).toBe("UNSUPPORTED_FORMAT");
  });

  it("rejects a container that does not match the declared format", () => {
    const gifBytes = probe(
      [stream({ codecName: "gif", codecType: "video", avgFrameRate: "12/1", nbReadPackets: 24 })],
      { formatName: "gif" },
    );
    const error = captureError(() => summarizeProbe(gifBytes, "mp4"));
    expect(error.code).toBe("UNSUPPORTED_FORMAT");
    expect(error.details).toMatchObject({ declared: "mp4", container: "gif", codec: "gif" });

    const webmBytes = probe(
      [stream({ codecName: "vp9", codecType: "video", avgFrameRate: "15/1", nbReadPackets: 30 })],
      { formatName: "matroska,webm", durationSeconds: 2 },
    );
    expect(captureError(() => summarizeProbe(webmBytes, "mp4")).code).toBe("UNSUPPORTED_FORMAT");
  });

  it("rejects codecs outside the accepted list for each container", () => {
    const proresMp4 = probe(
      [stream({ codecName: "prores", codecType: "video", avgFrameRate: "30/1", nbReadPackets: 60 })],
      { formatName: "mov,mp4,m4a,3gp,3g2,mj2", durationSeconds: 2 },
    );
    expect(captureError(() => summarizeProbe(proresMp4, "mp4")).code).toBe("UNSUPPORTED_FORMAT");

    const h264Webm = probe(
      [stream({ codecName: "h264", codecType: "video", avgFrameRate: "30/1", nbReadPackets: 60 })],
      { formatName: "matroska,webm", durationSeconds: 2 },
    );
    expect(captureError(() => summarizeProbe(h264Webm, "webm")).code).toBe("UNSUPPORTED_FORMAT");

    const staticPng = probe(
      [stream({ codecName: "png", codecType: "video", avgFrameRate: "0/0", nbReadPackets: 1 })],
      { formatName: "png_pipe" },
    );
    expect(captureError(() => summarizeProbe(staticPng, "apng")).code).toBe("UNSUPPORTED_FORMAT");

    const mp4Codec = probe(
      [stream({ codecName: "gif", codecType: "video", avgFrameRate: "12/1", nbReadPackets: 24 })],
      { formatName: "gif" },
    );
    expect(captureError(() => summarizeProbe(mp4Codec, "apng")).code).toBe("UNSUPPORTED_FORMAT");
  });

  it("accepts AV1 in WebM and VP9/AV1 in MP4", () => {
    const av1Webm = probe(
      [
        stream({
          codecName: "av1",
          codecType: "video",
          pixelFormat: "yuv420p10le",
          avgFrameRate: "30/1",
          nbReadPackets: 60,
        }),
      ],
      { formatName: "matroska,webm", durationSeconds: 2 },
    );
    expect(summarizeProbe(av1Webm, "webm").codec).toBe("av1");

    const vp9Mp4 = probe(
      [stream({ codecName: "vp9", codecType: "video", avgFrameRate: "30/1", nbReadPackets: 60 })],
      { formatName: "mov,mp4,m4a,3gp,3g2,mj2", durationSeconds: 2 },
    );
    expect(summarizeProbe(vp9Mp4, "mp4").codec).toBe("vp9");
  });

  it("rejects a source whose duration cannot be determined", () => {
    const unknownDuration = probe(
      [stream({ codecName: "h264", codecType: "video", avgFrameRate: "0/0", rFrameRate: "0/0" })],
      { formatName: "mp4", durationSeconds: 0 },
    );
    expect(captureError(() => summarizeProbe(unknownDuration, "mp4")).code).toBe("UNSUPPORTED_FORMAT");
  });
});
