import ipaddr from "ipaddr.js";
import { env } from "../env";

/**
 * Workers version of lib/fetcher.ts (same exports). There is no DNS lookup to pin here;
 * instead the `global_fetch_strictly_public` compatibility flag makes fetch() reach only
 * the public internet. The URL checks, manual redirects and size/time caps are the same.
 */

const MAX_REDIRECTS = 5;
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

export class FetchBlockedError extends Error {}

export function isBlockedAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return true;
  let addr = ipaddr.parse(address);
  if (addr.kind() === "ipv6" && (addr as ipaddr.IPv6).isIPv4MappedAddress()) {
    addr = (addr as ipaddr.IPv6).toIPv4Address();
  }
  return addr.range() !== "unicast";
}

function assertAllowedUrl(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new FetchBlockedError(`Blocked protocol ${url.protocol}`);
  }
  if (url.port && !((url.protocol === "http:" && url.port === "80") || (url.protocol === "https:" && url.port === "443"))) {
    throw new FetchBlockedError(`Blocked port ${url.port}`);
  }
  if (url.username || url.password) throw new FetchBlockedError("Credentials in URL");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (ipaddr.isValid(host) && isBlockedAddress(host)) {
    throw new FetchBlockedError(`Blocked address ${host}`);
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new FetchBlockedError(`Blocked host ${host}`);
  }
}

export type SafeResponse = { finalUrl: URL; status: number; contentType: string; body: string };
export type SafeBytesResponse = { finalUrl: URL; status: number; contentType: string; bytes: Buffer; truncated: boolean };

export async function safeFetch(input: string | URL, accept = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5"): Promise<SafeResponse> {
  const { finalUrl, status, contentType, bytes } = await safeFetchBytes(input, accept);
  const charset = /charset=([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
  let body: string;
  try {
    body = new TextDecoder(charset).decode(bytes);
  } catch {
    body = new TextDecoder("utf-8").decode(bytes);
  }
  return { finalUrl, status, contentType, body };
}

export async function safeFetchBytes(input: string | URL, accept = "*/*"): Promise<SafeBytesResponse> {
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(input.toString());

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertAllowedUrl(url);
    const res = await fetch(url, {
      redirect: "manual",
      signal: deadline,
      headers: { "user-agent": env().FETCH_USER_AGENT, accept, "accept-language": "en;q=1, *;q=0.5" },
    });

    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      url = new URL(res.headers.get("location")!, url);
      continue;
    }

    const contentType = res.headers.get("content-type") ?? "";
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES * 4) {
      await res.body?.cancel();
      return { finalUrl: url, status: res.status, contentType, bytes: Buffer.alloc(0), truncated: true };
    }

    const chunks: Uint8Array[] = [];
    let size = 0;
    let truncated = false;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.byteLength;
        if (size > MAX_BYTES) {
          truncated = true;
          break;
        }
      }
      await reader.cancel().catch(() => {});
    }
    const bytes = Buffer.concat(chunks).subarray(0, MAX_BYTES);
    return { finalUrl: url, status: res.status, contentType, bytes, truncated };
  }
  throw new FetchBlockedError("Too many redirects");
}
