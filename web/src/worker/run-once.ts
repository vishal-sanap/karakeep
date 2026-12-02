/**
 * One-shot job runner (used by GitHub Actions, see .github/workflows/jobs.yml):
 *   node --import tsx src/worker/run-once.ts enrich   # metadata + enrichment for everything waiting
 *   node --import tsx src/worker/run-once.ts threads  # rebuild threads (forced)
 *
 * The deployed Worker starts a run right after a save; a schedule catches anything missed.
 * Runs keep looping while new work keeps arriving, so a burst of saves shares one run.
 */
import { sql } from "@/lib/db";
import { runEnrich, runMetadata, runThreads, sweepTargets } from "@/lib/jobs";

const MAX_RUN_MS = 8 * 60_000;
const CONCURRENCY = 4;
/** Items still failing after this long stop being retried (marked failed / enrich_error). */
const GIVE_UP_AFTER_MIN = 60;

async function ageMinutes(ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await sql()<{ id: string; age: number }[]>`
    select id, extract(epoch from now() - saved_at)::float / 60 as age
    from discovery where id = any(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r.age]));
}

/** Runs `fn` over items, `limit` at a time. */
async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

async function enrichAll() {
  const started = Date.now();
  const attempted = new Set<string>();
  let done = 0;
  let failed = 0;

  while (Date.now() - started < MAX_RUN_MS) {
    // Each item is tried once per run; a later run retries it.
    const targets = (await sweepTargets(0)).filter((t) => !attempted.has(`${t.type}:${t.discoveryId}`));
    if (targets.length === 0) break;
    const ages = await ageMinutes(targets.map((t) => t.discoveryId));

    await pool(targets, CONCURRENCY, async (t) => {
      attempted.add(`${t.type}:${t.discoveryId}`);
      const final = (ages.get(t.discoveryId) ?? 0) > GIVE_UP_AFTER_MIN;
      try {
        if (t.type === "metadata") {
          if ((await runMetadata(t.discoveryId, { final })) === "enrich") {
            attempted.add(`enrich:${t.discoveryId}`);
            await runEnrich(t.discoveryId, { final });
          }
        } else {
          await runEnrich(t.discoveryId, { final });
        }
        done++;
      } catch (err) {
        failed++;
        console.warn(`[run] ${t.type} ${t.discoveryId} will retry next run: ${err instanceof Error ? err.message : err}`);
      }
    });
  }
  console.log(`[run] finished in ${Math.round((Date.now() - started) / 1000)}s: ${done} done, ${failed} to retry`);
}

async function main() {
  const job = process.argv[2] ?? "enrich";
  if (job === "threads") await runThreads({ force: true });
  else if (job === "enrich") await enrichAll();
  else throw new Error(`Unknown job "${job}" (expected enrich or threads)`);
}

main()
  .then(() => sql().end({ timeout: 5 }))
  .catch(async (err) => {
    console.error("[run] fatal", err);
    await sql().end({ timeout: 5 }).catch(() => {});
    process.exit(1);
  });
