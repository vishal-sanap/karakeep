import { sql } from "./db";
import { fetchMetadata, PermanentFetchError } from "./metadata";
import { FetchBlockedError } from "./fetcher";
import { fetchContent, type PageContent } from "./extract";
import { extractSummary, extractTags, titleCore, tokenize } from "./keywords";
import { EMBEDDING_MODEL, embed, embeddingText, toPgVector } from "./ai/embeddings";
import { buildThreads, usersWithEmbeddings } from "./threads/build";
import { stalePendingIds } from "./discoveries";
import { shortenTitle } from "./title";

/**
 * Background jobs, independent of the queue that runs them: pg-boss in the Node worker,
 * Cloudflare Queues on Workers. Each function throws when the job should be retried;
 * on the `final` attempt it records the failure instead.
 */

export const METADATA_RETRY_LIMIT = 3;
export const ENRICH_RETRY_LIMIT = 3;

export type JobMessage =
  | { type: "metadata"; discoveryId: string }
  | { type: "enrich"; discoveryId: string };

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Fetches title, description, thumbnail and type. Returns "enrich" when the next step should run. */
export async function runMetadata(discoveryId: string, { final }: { final: boolean }): Promise<"enrich" | null> {
  const rows = await sql()<{ original_url: string; title_edited: boolean }[]>`
    select original_url, title_edited from discovery where id = ${discoveryId}`;
  if (!rows[0]) return null; // deleted meanwhile

  try {
    const m = await fetchMetadata(rows[0].original_url);
    // Keep the long page title's words in the summary when the page has no description.
    const title = rows[0].title_edited ? m.title : await shortenTitle(m.title, { domain: m.domain, description: m.description });
    if (title !== m.title && !m.description) m.description = m.title;
    m.title = title;
    await sql()`
      update discovery set
        canonical_url = ${m.canonicalUrl},
        title         = case when title_edited then title else coalesce(${m.title}, title) end,
        summary       = coalesce(summary, ${m.description}),
        resource_type = ${m.resourceType},
        domain        = ${m.domain},
        thumbnail_url = ${m.thumbnailUrl},
        favicon_url   = ${m.faviconUrl},
        status        = 'ready',
        error         = null
      where id = ${discoveryId}`;
    console.log(`[metadata] ready ${discoveryId} ${m.title ?? ""}`);
    return "enrich";
  } catch (err) {
    // Partial records stay usable: on the final attempt mark failed, keep the URL.
    // Blocked URLs and 4xx responses won't fix themselves; don't retry them.
    const permanent = err instanceof FetchBlockedError || err instanceof PermanentFetchError;
    const last = permanent || final;
    await sql()`
      update discovery set error = ${msg(err).slice(0, 500)},
        status = ${last ? "failed" : "pending"}::discovery_status
      where id = ${discoveryId}`;
    console.warn(`[metadata] ${last ? "failed" : "retrying"} ${discoveryId}: ${msg(err)}`);
    if (!last) throw err;
    return null;
  }
}

type EnrichRow = {
  user_id: string;
  original_url: string;
  title: string | null;
  summary: string | null;
  why_note: string | null;
  domain: string | null;
  tags: string[];
  tags_edited: boolean;
};

/**
 * Enrichment for one discovery:
 *   1. content: re-fetch the page, extract main text (never stored)
 *   2. summary + tags: extractive summary, keyword tags scored against the library
 *   3. embed: bge-small over title, why-note, summary, tags and the start of the text
 * If the page can't be fetched, the existing summary/tags are kept and the
 * embedding is built from stored fields only. Also re-run after why-note edits.
 */
export async function runEnrich(discoveryId: string, { final }: { final: boolean }): Promise<void> {
  const rows = await sql()<EnrichRow[]>`
    select user_id, original_url, title, summary, why_note, domain, tags, tags_edited
    from discovery where id = ${discoveryId}`;
  const d = rows[0];
  if (!d) return; // deleted meanwhile

  let content: PageContent | null = null;
  try {
    content = await fetchContent(d.original_url);
  } catch (err) {
    console.warn(`[enrich] content unavailable ${discoveryId}: ${msg(err)}`);
  }

  try {
    // Nothing readable came back (e.g. YouTube without an API key): keep the stored summary
    // and tags rather than replacing them with nothing; new items with no tags get title tags.
    if (content && !content.description && !content.text) content = null;
    if (!content && d.tags.length === 0 && d.title) {
      d.tags = extractTags({ title: d.title, description: d.summary, body: null }, { docFreq: await libraryDocFreq(d.user_id, discoveryId) });
    }
    if (content) {
      // Only the page's own description: feeding back our stored summary would
      // double-count its phrases on every re-run.
      const summary = extractSummary(content.description, content.text) ?? d.summary;
      const docFreq = await libraryDocFreq(d.user_id, discoveryId);
      const tags = extractTags({ title: d.title, description: content.description, body: content.text }, { docFreq });
      d.summary = summary;
      if (tags.length && !d.tags_edited) d.tags = tags;
    }
    const [vec] = await embed([embeddingText({ ...d, body: content?.text })], "document");
    await sql()`
      update discovery set
        summary = ${d.summary}, tags = ${d.tags},
        embedding = ${toPgVector(vec)}::vector, embedding_model = ${EMBEDDING_MODEL},
        enriched_at = now(), enrich_error = null
      where id = ${discoveryId}`;
    console.log(`[enrich] done ${discoveryId}${content ? "" : " (from stored fields)"} tags=[${d.tags.join(", ")}]`);
  } catch (err) {
    if (!final) throw err;
    // Terminal: record it so the sweep stops re-queuing this item.
    await sql()`update discovery set enrich_error = ${msg(err).slice(0, 500)} where id = ${discoveryId}`;
    console.warn(`[enrich] failed ${discoveryId}: ${msg(err)}`);
  }
}

/** Rebuilds threads for one user, or (nightly) every user whose library changed. */
export async function runThreads({ userId, force }: { userId?: string; force?: boolean }): Promise<void> {
  const users = userId ? [userId] : await usersWithEmbeddings();
  for (const id of users) {
    const r = await buildThreads(id, { force });
    console.log(
      r.skipped
        ? `[threads] ${id}: unchanged, skipped`
        : `[threads] ${id}: ${r.threads} threads from ${r.items} items (+${r.created} new, -${r.removed} removed)`,
    );
  }
}

/**
 * Work waiting to be done: items stuck in `pending` need metadata; ready items without a
 * current embedding need enrichment. `olderThanMinutes` skips items a live worker is
 * probably still handling (0 = everything, for the one-shot runner).
 */
export async function sweepTargets(olderThanMinutes = 2): Promise<JobMessage[]> {
  const pending = (await stalePendingIds(olderThanMinutes)).map((id) => ({ type: "metadata" as const, discoveryId: id }));
  const unenriched = (await unenrichedIds(200, olderThanMinutes)).map((id) => ({ type: "enrich" as const, discoveryId: id }));
  return [...pending, ...unenriched];
}

/**
 * Share of the user's library whose title/summary/tags contain a term. Lets
 * tag extraction skip words that are everywhere in *this* library.
 */
async function libraryDocFreq(userId: string, excludeId: string): Promise<((term: string) => number) | undefined> {
  const rows = await sql()<{ title: string | null; summary: string | null; tags: string[] }[]>`
    select title, summary, tags from discovery
    where user_id = ${userId} and id <> ${excludeId}
    order by saved_at desc limit 2000`;
  if (rows.length < 5) return undefined; // too small to say what's "common"
  const df = new Map<string, number>();
  for (const r of rows) {
    const terms = new Set([...tokenize(`${titleCore(r.title) ?? ""} ${r.summary ?? ""}`), ...r.tags]);
    for (const t of terms) df.set(t, (df.get(t) ?? 0) + 1);
  }
  // A bigram is as common as its rarer word.
  return (term) => Math.min(...term.split(" ").map((p) => (df.get(p) ?? 0) / rows.length));
}

/**
 * Ready items that still need enrichment (never enriched, or embedded with a
 * different model) and have no recorded terminal error.
 */
export async function unenrichedIds(limit = 200, olderThanMinutes = 2): Promise<string[]> {
  const rows = await sql()<{ id: string }[]>`
    select id from discovery
    where status = 'ready' and enrich_error is null
      and (enriched_at is null or embedding is null or embedding_model is distinct from ${EMBEDDING_MODEL})
      and saved_at < now() - make_interval(mins => ${olderThanMinutes})
    order by saved_at desc
    limit ${limit}`;
  return rows.map((r) => r.id);
}
