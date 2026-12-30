import { describe, expect, it } from "vitest";
import { friendlyJobError } from "./errors";

describe("friendlyJobError", () => {
  it("explains unsupported and static sources", () => {
    expect(friendlyJobError("UNSUPPORTED_FORMAT").title).toMatch(/animation/i);
    expect(friendlyJobError("NOT_ANIMATED").title).toMatch(/animation/i);
  });

  it("gives specific titles for the common conversion failures", () => {
    expect(friendlyJobError("STICKER_TOO_LARGE").title).toContain("500 KB");
    expect(friendlyJobError("FILE_TOO_LARGE").title).toContain("too large");
    expect(friendlyJobError("SOURCE_TOO_LONG").title).toContain("too long");
    expect(friendlyJobError("EXTRACTION_DISABLED").message).toMatch(/upload/i);
  });

  it("falls back to the server message for generic conversion failures", () => {
    const fallback = friendlyJobError("CONVERSION_FAILED", "The worker ran out of memory");
    expect(fallback.message).toBe("The worker ran out of memory");
    expect(friendlyJobError("CONVERSION_FAILED").message.length).toBeGreaterThan(10);
    expect(friendlyJobError(undefined).title).toBe("Something went wrong");
  });
});
