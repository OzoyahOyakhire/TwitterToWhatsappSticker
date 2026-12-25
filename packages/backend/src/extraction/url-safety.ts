import { lookup } from "node:dns/promises";
import net from "node:net";
import { ExtractionError } from "./errors";

export const MAX_EXTRACTION_URL_LENGTH = 2048;

export interface HostAddress {
  address: string;
  family: number;
}

/** Resolve a hostname to every address it maps to. Injectable for tests. */
export type HostResolver = (hostname: string) => Promise<HostAddress[]>;

export const nodeHostResolver: HostResolver = async (hostname) => {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({ address: entry.address, family: entry.family === 6 ? 6 : 4 }));
};

function stripBrackets(host: string): string {
  const trimmed = host.trim();
  return trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
}

function normalizeHostname(hostname: string): string {
  return stripBrackets(hostname).toLowerCase().replace(/\.+$/, "");
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    // Reject leading zeros: "010.0.0.1" is ambiguous (octal in some parsers).
    if (part.length > 1 && part.startsWith("0")) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    octets.push(value);
  }
  return octets as [number, number, number, number];
}

function isPublicIpv4(octets: readonly number[]): boolean {
  const a = octets[0] ?? 0;
  const b = octets[1] ?? 0;
  const c = octets[2] ?? 0;
  if (a === 0) return false; // 0.0.0.0/8 "this network"
  if (a === 10) return false; // private
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT 100.64.0.0/10
  if (a === 127) return false; // loopback
  if (a === 169 && b === 254) return false; // link-local, incl. 169.254.169.254 metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 0 && c === 0) return false; // IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return false; // TEST-NET-1
  if (a === 192 && b === 168) return false; // private
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

function parseIpv6Groups(input: string): number[] | null {
  let text = input.toLowerCase();
  const zoneIndex = text.indexOf("%");
  if (zoneIndex >= 0) text = text.slice(0, zoneIndex);

  // Rewrite an embedded dotted IPv4 tail (e.g. ::ffff:127.0.0.1) as two hextets.
  const lastColon = text.lastIndexOf(":");
  if (lastColon >= 0) {
    const tail = text.slice(lastColon + 1);
    if (tail.includes(".")) {
      const octets = parseIpv4Octets(tail);
      if (!octets) return null;
      const high = ((octets[0] << 8) | octets[1]).toString(16);
      const low = ((octets[2] << 8) | octets[3]).toString(16);
      text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
    }
  }

  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parseGroups = (part: string): number[] | null => {
    if (part === "") return [];
    const groups: number[] = [];
    for (const token of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      groups.push(parseInt(token, 16));
    }
    return groups;
  };
  const head = parseGroups(halves[0] ?? "");
  const tail = halves.length === 2 ? parseGroups(halves[1] ?? "") : [];
  if (head === null || tail === null) return null;

  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    return [...head, ...new Array<number>(missing).fill(0), ...tail];
  }
  return head.length === 8 ? head : null;
}

function ipv4FromHextets(high: number, low: number): number[] {
  return [high >> 8, high & 0xff, low >> 8, low & 0xff];
}

function isPublicIpv6(groups: readonly number[]): boolean {
  const g = (index: number): number => groups[index] ?? 0;

  // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) addresses.
  if (g(0) === 0 && g(1) === 0 && g(2) === 0 && g(3) === 0 && g(4) === 0 && (g(5) === 0 || g(5) === 0xffff)) {
    // Evaluate the embedded IPv4 address with the IPv4 policy. This also
    // rejects :: and ::1 because 0.0.0.0/8 is not public.
    return isPublicIpv4(ipv4FromHextets(g(6), g(7)));
  }
  // NAT64 well-known prefix 64:ff9b::/96.
  if (g(0) === 0x64 && g(1) === 0xff9b && g(2) === 0 && g(3) === 0 && g(4) === 0 && g(5) === 0) {
    return isPublicIpv4(ipv4FromHextets(g(6), g(7)));
  }
  // 6to4 2002::/16 is deprecated and can embed arbitrary IPv4 targets; block it outright.
  if (g(0) === 0x2002) return false;
  // Teredo 2001:0000::/32 and benchmarking 2001:0002::/48.
  if (g(0) === 0x2001 && (g(1) === 0x0000 || g(1) === 0x0002)) return false;
  // Documentation 2001:db8::/32.
  if (g(0) === 0x2001 && g(1) === 0x0db8) return false;
  // Discard-only 100::/64.
  if (g(0) === 0x0100 && g(1) === 0 && g(2) === 0 && g(3) === 0) return false;
  if ((g(0) & 0xfe00) === 0xfc00) return false; // unique local fc00::/7
  if ((g(0) & 0xffc0) === 0xfe80) return false; // link-local fe80::/10
  if ((g(0) & 0xffc0) === 0xfec0) return false; // deprecated site-local fec0::/10
  if ((g(0) & 0xff00) === 0xff00) return false; // multicast ff00::/8
  return true;
}

/** True only for globally routable unicast addresses. */
export function isPublicIpAddress(ip: string): boolean {
  const normalized = stripBrackets(ip);
  const family = net.isIP(normalized);
  if (family === 4) {
    const octets = parseIpv4Octets(normalized);
    return octets !== null && isPublicIpv4(octets);
  }
  if (family === 6) {
    const groups = parseIpv6Groups(normalized);
    return groups !== null && isPublicIpv6(groups);
  }
  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".lan", ".intranet", ".corp"];

/**
 * Parse and statically validate a user-supplied link. Rejects non-http(s)
 * schemes, embedded credentials, internal host names and private IP literals
 * (WHATWG URL parsing normalizes numeric IPv4 forms such as `2130706433`).
 * DNS resolution is checked separately by `resolveSafeTarget`.
 */
export function parseExtractionUrl(raw: string): URL {
  const input = typeof raw === "string" ? raw.trim() : "";
  if (input.length < 8 || input.length > MAX_EXTRACTION_URL_LENGTH) {
    throw new ExtractionError("INVALID_URL", `The link must be between 8 and ${MAX_EXTRACTION_URL_LENGTH} characters`);
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new ExtractionError("INVALID_URL", "The link is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ExtractionError("INVALID_URL", "Only http:// and https:// links are supported");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ExtractionError("INVALID_URL", "Links with embedded credentials are not allowed");
  }
  const host = normalizeHostname(url.hostname);
  if (host === "") {
    throw new ExtractionError("INVALID_URL", "The link has no host name");
  }
  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new ExtractionError("UNSAFE_URL", "The link points to a private or reserved host");
  }
  if (net.isIP(host) !== 0 && !isPublicIpAddress(host)) {
    throw new ExtractionError("UNSAFE_URL", "The link points to a private or reserved network address");
  }
  return url;
}

const X_HOSTNAMES = new Set(["x.com", "twitter.com", "t.co"]);

/** True for X/Twitter hosts (including mobile/www subdomains). */
export function isTwitterHost(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  for (const base of X_HOSTNAMES) {
    if (host === base || host.endsWith(`.${base}`)) return true;
  }
  return false;
}

/** Coarse source platform label stored on the conversion row before extraction finishes. */
export function platformForUrl(url: URL): "x" | "direct" {
  return isTwitterHost(url.hostname) ? "x" : "direct";
}

export interface ResolveSafeTargetOptions {
  resolver?: HostResolver;
  /** Test seam; production always uses `isPublicIpAddress`. */
  isAllowedAddress?: (ip: string) => boolean;
}

export interface ResolvedTarget {
  url: URL;
  /** Pinned address the HTTP client must connect to. */
  address: string;
  family: number;
}

/**
 * Resolve the URL's host through the supplied resolver and require every
 * returned address to be public. The returned address is pinned for the
 * connection so DNS cannot be rebound between validation and use.
 */
export async function resolveSafeTarget(url: URL, options: ResolveSafeTargetOptions = {}): Promise<ResolvedTarget> {
  const resolver = options.resolver ?? nodeHostResolver;
  const isAllowed = options.isAllowedAddress ?? isPublicIpAddress;
  const host = normalizeHostname(url.hostname);
  const literalFamily = net.isIP(host);
  if (literalFamily !== 0) {
    if (!isAllowed(host)) {
      throw new ExtractionError("UNSAFE_URL", "The link points to a private or reserved network address");
    }
    return { url, address: host, family: literalFamily };
  }

  let addresses: HostAddress[];
  try {
    addresses = await resolver(host);
  } catch (error) {
    throw new ExtractionError("INVALID_URL", "The link's host name could not be resolved", { cause: error });
  }
  if (addresses.length === 0) {
    throw new ExtractionError("INVALID_URL", "The link's host name could not be resolved");
  }
  for (const entry of addresses) {
    if (!isAllowed(entry.address)) {
      throw new ExtractionError("UNSAFE_URL", "The link resolves to a private or reserved network address");
    }
  }
  const first = addresses[0];
  if (!first) throw new ExtractionError("INVALID_URL", "The link's host name could not be resolved");
  return { url, address: first.address, family: first.family };
}
