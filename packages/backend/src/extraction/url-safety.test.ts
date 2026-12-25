import { describe, expect, it } from "vitest";
import { ExtractionError } from "./errors";
import {
  isPublicIpAddress,
  isTwitterHost,
  parseExtractionUrl,
  platformForUrl,
  resolveSafeTarget,
  type HostResolver,
} from "./url-safety";

function errorCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ExtractionError);
    return (error as ExtractionError).code;
  }
  throw new Error("Expected function to throw ExtractionError");
}

async function rejectionCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ExtractionError);
    return (error as ExtractionError).code;
  }
  throw new Error("Expected promise to reject with ExtractionError");
}

describe("isPublicIpAddress", () => {
  it("accepts globally routable IPv4 addresses", () => {
    for (const ip of ["1.1.1.1", "8.8.8.8", "93.184.216.34", "172.15.0.1", "172.32.0.1", "100.63.255.255", "100.128.0.1", "169.253.255.255", "192.167.255.255"]) {
      expect(isPublicIpAddress(ip), ip).toBe(true);
    }
  });

  it("rejects private, loopback, link-local, CGNAT, documentation, multicast and reserved IPv4", () => {
    const blocked = [
      "0.0.0.0",
      "0.1.2.3",
      "10.0.0.1",
      "10.255.255.255",
      "100.64.0.1",
      "100.127.255.255",
      "127.0.0.1",
      "127.255.255.254",
      "169.254.169.254",
      "169.254.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.1",
      "192.0.2.5",
      "192.168.1.1",
      "198.18.0.1",
      "198.19.255.255",
      "198.51.100.7",
      "203.0.113.9",
      "224.0.0.1",
      "239.255.255.255",
      "240.0.0.1",
      "255.255.255.255",
    ];
    for (const ip of blocked) {
      expect(isPublicIpAddress(ip), ip).toBe(false);
    }
  });

  it("evaluates IPv6 public addresses and rejects internal ranges", () => {
    for (const ip of ["2606:4700:4700::1111", "2001:4860:4860::8888", "2a00:1450:4001:80f::200e", "[2606:4700:4700::1111]"]) {
      expect(isPublicIpAddress(ip), ip).toBe(true);
    }
    const blocked = [
      "::",
      "::1",
      "0:0:0:0:0:0:0:1",
      "fe80::1",
      "febf::1",
      "fc00::1",
      "fd12:3456:789a::1",
      "ff02::1",
      "fec0::1",
      "100::1",
      "2001:db8::1",
      "2001::1",
      "2001:2::1",
      "64:ff9b::7f00:1",
      "64:ff9b::a00:1",
      "2002:7f00:1::1",
      "2002:0a00:1::1",
      "2002:0808:0808::1",
    ];
    for (const ip of blocked) {
      expect(isPublicIpAddress(ip), ip).toBe(false);
    }
  });

  it("handles IPv4-mapped and IPv4-compatible IPv6 addresses by their embedded IPv4", () => {
    expect(isPublicIpAddress("::ffff:127.0.0.1")).toBe(false);
    expect(isPublicIpAddress("::ffff:10.0.0.1")).toBe(false);
    expect(isPublicIpAddress("::ffff:169.254.169.254")).toBe(false);
    expect(isPublicIpAddress("::ffff:8.8.8.8")).toBe(true);
    expect(isPublicIpAddress("::127.0.0.1")).toBe(false);
    expect(isPublicIpAddress("::8.8.8.8")).toBe(true);
    expect(isPublicIpAddress("fe80::1%eth0")).toBe(false);
  });

  it("returns false for non-IP input", () => {
    expect(isPublicIpAddress("example.com")).toBe(false);
    expect(isPublicIpAddress("")).toBe(false);
    expect(isPublicIpAddress("999.1.1.1")).toBe(false);
    expect(isPublicIpAddress("010.0.0.1")).toBe(false);
  });
});

describe("parseExtractionUrl", () => {
  it("accepts public http(s) URLs and returns a normalized URL", () => {
    const url = parseExtractionUrl("  https://Example.com:443/watch?v=1#frag  ");
    expect(url.toString()).toBe("https://example.com/watch?v=1#frag");
    expect(parseExtractionUrl("http://8.8.8.8/a.gif").hostname).toBe("8.8.8.8");
  });

  it("rejects malformed, too short/long and non-http(s) URLs as INVALID_URL", () => {
    for (const raw of ["short", "not a url at all", "ftp://example.com/file.gif", "file:///etc/passwd", "javascript:alert(1)", "data:video/mp4;base64,AAAA", `https://example.com/${"a".repeat(2100)}`]) {
      expect(errorCode(() => parseExtractionUrl(raw)), raw.slice(0, 40)).toBe("INVALID_URL");
    }
  });

  it("rejects links with embedded credentials", () => {
    expect(errorCode(() => parseExtractionUrl("https://user:pass@example.com/a.gif"))).toBe("INVALID_URL");
    expect(errorCode(() => parseExtractionUrl("https://user@example.com/a.gif"))).toBe("INVALID_URL");
  });

  it("rejects localhost, internal host names and private IP literals as UNSAFE_URL", () => {
    const unsafe = [
      "http://localhost:3000/api/jobs",
      "http://LOCALHOST./",
      "http://app.localhost/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://printer.local/",
      "http://db.internal/",
      "http://service.home.arpa/",
      "http://127.0.0.1/",
      "http://127.1/",
      "http://2130706433/",
      "http://0x7f000001/",
      "http://0.0.0.0/",
      "http://10.0.0.5/",
      "http://172.16.0.1/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://100.64.0.1/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[fd00::1]/",
      "http://[fe80::1]/",
    ];
    for (const raw of unsafe) {
      expect(errorCode(() => parseExtractionUrl(raw)), raw).toBe("UNSAFE_URL");
    }
  });

  it("allows public IP literals", () => {
    expect(parseExtractionUrl("http://8.8.8.8/").hostname).toBe("8.8.8.8");
    expect(parseExtractionUrl("https://[2606:4700:4700::1111]/").hostname).toBe("[2606:4700:4700::1111]");
  });
});

describe("resolveSafeTarget", () => {
  const publicResolver: HostResolver = async () => [
    { address: "93.184.216.34", family: 4 },
    { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
  ];

  it("resolves a public hostname and pins the first validated address", async () => {
    const url = parseExtractionUrl("https://example.com/a.gif");
    const target = await resolveSafeTarget(url, { resolver: publicResolver });
    expect(target).toMatchObject({ address: "93.184.216.34", family: 4 });
    expect(target.url).toBe(url);
  });

  it("rejects a hostname that resolves to any private address", async () => {
    const url = parseExtractionUrl("https://rebind.example/a.gif");
    const mixed: HostResolver = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ];
    expect(await rejectionCode(resolveSafeTarget(url, { resolver: mixed }))).toBe("UNSAFE_URL");

    const metadata: HostResolver = async () => [{ address: "169.254.169.254", family: 4 }];
    expect(await rejectionCode(resolveSafeTarget(url, { resolver: metadata }))).toBe("UNSAFE_URL");

    const mapped: HostResolver = async () => [{ address: "::ffff:10.0.0.1", family: 6 }];
    expect(await rejectionCode(resolveSafeTarget(url, { resolver: mapped }))).toBe("UNSAFE_URL");
  });

  it("reports unresolvable hostnames and empty answers as INVALID_URL", async () => {
    const url = parseExtractionUrl("https://does-not-exist.invalid/a.gif");
    const failing: HostResolver = async () => {
      throw new Error("ENOTFOUND");
    };
    expect(await rejectionCode(resolveSafeTarget(url, { resolver: failing }))).toBe("INVALID_URL");
    expect(await rejectionCode(resolveSafeTarget(url, { resolver: async () => [] }))).toBe("INVALID_URL");
  });

  it("enforces the policy on IP literals without calling the resolver", async () => {
    let called = false;
    const resolver: HostResolver = async () => {
      called = true;
      return [];
    };
    expect(await rejectionCode(resolveSafeTarget(new URL("http://127.0.0.1/"), { resolver }))).toBe("UNSAFE_URL");
    expect(await rejectionCode(resolveSafeTarget(new URL("http://[::1]/"), { resolver }))).toBe("UNSAFE_URL");
    expect(called).toBe(false);

    const target = await resolveSafeTarget(new URL("https://8.8.8.8/x"), { resolver });
    expect(target).toMatchObject({ address: "8.8.8.8", family: 4 });
    expect(called).toBe(false);
  });

  it("supports a permissive address policy for local test servers", async () => {
    const url = new URL("http://127.0.0.1:8080/file.gif");
    const target = await resolveSafeTarget(url, { isAllowedAddress: () => true });
    expect(target).toMatchObject({ address: "127.0.0.1", family: 4 });
  });
});

describe("platform helpers", () => {
  it("recognises X/Twitter hosts and nothing else", () => {
    for (const host of ["x.com", "www.x.com", "mobile.x.com", "twitter.com", "mobile.twitter.com", "t.co"]) {
      expect(isTwitterHost(host), host).toBe(true);
    }
    for (const host of ["example.com", "notx.com", "x.com.evil.example", "twitter.com.evil.example", "video.twimg.com"]) {
      expect(isTwitterHost(host), host).toBe(false);
    }
  });

  it("maps URLs to a coarse platform label", () => {
    expect(platformForUrl(new URL("https://x.com/user/status/1"))).toBe("x");
    expect(platformForUrl(new URL("https://twitter.com/user/status/1"))).toBe("x");
    expect(platformForUrl(new URL("https://example.com/cat.gif"))).toBe("direct");
  });
});
