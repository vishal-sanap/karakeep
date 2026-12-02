import * as cheerio from "cheerio";
import { safeFetch } from "./fetcher";
import { env } from "./env";
import { parseHttpUrl, youtubeVideoId } from "./url";

/** A failure retrying won't fix (e.g. 404, 410, 403). */
export class PermanentFetchError extends Error {}

export type PageMetadata = {
  canonicalUrl: string | null;
  title: string | null;
  description: string | null;
  resourceType: string;
  domain: string;
  thumbnailUrl: string | null;
  faviconUrl: string | null;
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Some sites (GitHub) double-encode meta tags, so "&amp;" survives the HTML parser. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const clean = (s: string | undefined | null, max = 500) => {
  const v = s && decodeEntities(s).replace(/\s+/g, " ").trim();
  return v ? v.slice(0, max) : null;
};

/** Only keep http(s) absolute URLs from page-supplied attributes. */
const absUrl = (href: string | undefined, base: URL) => {
  if (!href) return null;
  try {
    const u = new URL(href, base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
};

function typeFrom(ogType: string | null, contentType: string, url: URL): string {
  if (contentType.includes("application/pdf") || url.pathname.toLowerCase().endsWith(".pdf")) return "pdf";
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  const host = url.hostname.replace(/^www\./, "");
  if (host === "github.com") return "repo";
  if (/(^|\.)(twitter|x)\.com$/.test(host)) return "post";
  if (ogType?.startsWith("video")) return "video";
  if (ogType === "article") return "article";
  return "webpage";
}

export function parseHtmlMetadata(html: string, finalUrl: URL, contentType: string): PageMetadata {
  const $ = cheerio.load(html);
  const meta = (sel: string) => $(`meta[${sel}]`).attr("content");

  const canonical = absUrl($('link[rel="canonical"]').attr("href"), finalUrl);
  const ogType = clean(meta('property="og:type"'), 50);
  const icon =
    $('link[rel="icon"][sizes="32x32"]').attr("href") ??
    $('link[rel="icon"]').attr("href") ??
    $('link[rel="shortcut icon"]').attr("href") ??
    $('link[rel="apple-touch-icon"]').attr("href") ??
    "/favicon.ico";

  return {
    canonicalUrl: canonical,
    title: clean(meta('property="og:title"') ?? meta('name="twitter:title"') ?? $("title").first().text(), 300),
    description: clean(meta('property="og:description"') ?? meta('name="description"') ?? meta('name="twitter:description"'), 1000),
    resourceType: typeFrom(ogType, contentType, finalUrl),
    domain: finalUrl.hostname.replace(/^www\./, ""),
    thumbnailUrl: absUrl(meta('property="og:image"') ?? meta('name="twitter:image"'), finalUrl),
    faviconUrl: absUrl(icon, finalUrl),
  };
}

/**
 * YouTube's public oEmbed endpoint: title, channel and thumbnail, no key needed. Scraping the
 * watch page doesn't work from data-centre IPs (GitHub Actions, Cloudflare): YouTube serves a
 * consent/bot page whose title is just "- YouTube".
 */
async function youtubeOembed(videoId: string): Promise<PageMetadata | null> {
  const watch = `https://www.youtube.com/watch?v=${videoId}`;
  const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 401 || res.status === 403 || res.status === 404) throw new PermanentFetchError(`YouTube video unavailable (${res.status})`);
  if (!res.ok) throw new Error(`YouTube oEmbed ${res.status}`);
  const o = (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
  if (!o.title) return null;
  return {
    canonicalUrl: watch,
    title: clean(o.title, 300),
    description: o.author_name ? clean(`Video by ${o.author_name}`, 1000) : null,
    resourceType: "video",
    domain: "youtube.com",
    // hqdefault is what oEmbed returns; maxresdefault isn't guaranteed to exist.
    thumbnailUrl: o.thumbnail_url ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    faviconUrl: "https://www.youtube.com/favicon.ico",
  };
}

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const PROMO_RE =
  /\b(subscribe|sponsor(ed|s)?|use (my )?code|coupon|discount|promo code|affiliate|patreon|merch|business (inquiries|enquiries)|for (business|collab)|e-?mail( me)?:|follow (me|us)|join (my|our|the) (newsletter|discord|community|channel)|link(s)? (in|below|above)|check (it )?out|sign up|free trial|% off|giveaway|gear i use|my setup)\b/i;
const SOCIAL_RE = /\b(instagram|twitter|linkedin|tiktok|facebook|discord|telegram|threads|x\.com|github|website|newsletter|podcast)\b/i;
const LINK_SECTION_RE = /^(useful |important |my |our )?(links?|resources|socials?|connect|follow|find me|where to find|support( the channel)?|credits|music)\b[^.!?]*:?$/i;
const TIMESTAMP_RE = /^\(?\d{1,2}:\d{2}(?::\d{2})?\)?\s*[-–—:|]?\s*/;

/**
 * Creators pad YouTube descriptions with links, socials, sponsor reads and hashtags, which turn
 * into junk tags ("utm", "links"). Keep the prose and chapter titles; drop the rest.
 */
export function cleanYoutubeDescription(raw: string): string {
  const out: string[] = [];
  let inLinkSection = false;
  for (let line of raw.split(/\r?\n/)) {
    line = line.trim();
    if (!line) {
      inLinkSection = false;
      continue;
    }
    if (inLinkSection) continue;
    const hadUrl = URL_RE.test(line);
    URL_RE.lastIndex = 0;
    line = line.replace(URL_RE, "").replace(TIMESTAMP_RE, "").trim();
    // Hashtags, @handles, emoji and separators are noise wherever they are.
    line = line.replace(/(^|\s)[#@][\p{L}\p{N}_.]+/gu, " ").replace(/[\p{Extended_Pictographic}\p{Variation_Selector}\p{Join_Control}]/gu, "").trim();
    if (LINK_SECTION_RE.test(line)) {
      inLinkSection = true;
      continue;
    }
    if (!/[\p{L}\p{N}]/u.test(line)) continue;
    if (PROMO_RE.test(line)) continue;
    const words = line.split(/\s+/).length;
    // A label left behind by a removed link ("Instagram:", "Course -") or a short social line.
    if (hadUrl && (words <= 6 || /[:\-–—|]$/.test(line))) continue;
    if (SOCIAL_RE.test(line) && words <= 6) continue;
    out.push(/[.!?:]$/.test(line) ? line : `${line}.`);
  }
  return out.join(" ");
}

async function youtubeMetadata(videoId: string): Promise<PageMetadata | null> {
  const key = env().YOUTUBE_API_KEY;
  if (!key) return youtubeOembed(videoId);
  const api = new URL("https://www.googleapis.com/youtube/v3/videos");
  api.searchParams.set("part", "snippet");
  api.searchParams.set("id", videoId);
  api.searchParams.set("key", key);
  const res = await fetch(api, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`YouTube API ${res.status}`);
  const data = (await res.json()) as {
    items?: { snippet: { title: string; description: string; channelTitle: string; thumbnails: Record<string, { url: string }> } }[];
  };
  const s = data.items?.[0]?.snippet;
  if (!s) return null;
  const thumb = s.thumbnails.maxres ?? s.thumbnails.high ?? s.thumbnails.medium ?? s.thumbnails.default;
  return {
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    title: clean(s.title, 300),
    description: clean(`${s.channelTitle}: ${cleanYoutubeDescription(s.description)}`, 1000),
    resourceType: "video",
    domain: "youtube.com",
    thumbnailUrl: thumb?.url ?? null,
    faviconUrl: "https://www.youtube.com/favicon.ico",
  };
}

export async function fetchMetadata(originalUrl: string): Promise<PageMetadata> {
  const url = parseHttpUrl(originalUrl);
  if (!url) throw new Error("Invalid URL");

  const yt = youtubeVideoId(url);
  if (yt) {
    const m = await youtubeMetadata(yt);
    if (m) return m;
  }

  const res = await safeFetch(url);
  if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
    throw new PermanentFetchError(`HTTP ${res.status}`);
  }
  if (res.status >= 400) throw new Error(`HTTP ${res.status}`);
  if (!res.contentType.includes("html")) {
    return {
      canonicalUrl: null,
      title: decodeURIComponent(res.finalUrl.pathname.split("/").pop() || res.finalUrl.hostname),
      description: null,
      resourceType: typeFrom(null, res.contentType, res.finalUrl),
      domain: res.finalUrl.hostname.replace(/^www\./, ""),
      thumbnailUrl: null,
      faviconUrl: absUrl("/favicon.ico", res.finalUrl),
    };
  }
  return parseHtmlMetadata(res.body, res.finalUrl, res.contentType);
}
