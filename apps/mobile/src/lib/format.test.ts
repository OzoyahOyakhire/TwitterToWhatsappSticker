import { describe, expect, it } from "vitest";
import { formatBytes, formatCountdown, formatSeconds, sizePercentUsed } from "./format";

describe("formatBytes", () => {
  it("formats bytes, kilobytes and megabytes the way the web app does", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(175 * 1024)).toBe("175 KB");
    expect(formatBytes(512 * 1024)).toBe("512 KB");
    expect(formatBytes(2.5 * 1024 * 1024)).toBe("2.5 MB");
  });

  it("returns a dash for missing or invalid values", () => {
    expect(formatBytes(null)).toBe("\u2014");
    expect(formatBytes(undefined)).toBe("\u2014");
    expect(formatBytes(Number.NaN)).toBe("\u2014");
    expect(formatBytes(-1)).toBe("\u2014");
  });
});

describe("formatSeconds", () => {
  it("keeps two decimals under ten seconds and one above", () => {
    expect(formatSeconds(4.456)).toBe("4.46 s");
    expect(formatSeconds(10)).toBe("10.0 s");
    expect(formatSeconds(12.34)).toBe("12.3 s");
    expect(formatSeconds(null)).toBe("\u2014");
  });
});

describe("sizePercentUsed", () => {
  it("reports the share of the 500 KB limit used", () => {
    expect(sizePercentUsed(250 * 1024, 500 * 1024)).toBe(50);
    expect(sizePercentUsed(480 * 1024, 500 * 1024)).toBe(96);
  });

  it("clamps and tolerates bad input", () => {
    expect(sizePercentUsed(900 * 1024, 500 * 1024)).toBe(100);
    expect(sizePercentUsed(0, 500 * 1024)).toBe(0);
    expect(sizePercentUsed(-5, 500 * 1024)).toBe(0);
  });
});

describe("formatCountdown", () => {
  it("formats seconds, minutes and hours", () => {
    expect(formatCountdown(45)).toBe("45s");
    expect(formatCountdown(125)).toBe("2m 05s");
    expect(formatCountdown(3661)).toBe("1h 1m");
    expect(formatCountdown(-3)).toBe("0s");
  });
});
