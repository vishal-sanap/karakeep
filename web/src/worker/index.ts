/**
 * unfold worker (Node): runs background jobs from pg-boss.
 * Run: pnpm worker   (dev: pnpm worker:dev)
 * On Cloudflare the same jobs run from a Queue instead (see web/worker.ts).
 *
 * Pipeline: metadata -> enrich (content extraction, summary + tags, embedding).
 * Separate queues so each step retries independently.
 */
import { PgBoss, type Job } from "pg-boss";
import { env } from "@/lib/env";
import { sql } from "@/lib/db";
import { QUEUES, type EnrichJob, type MetadataJob, type ThreadsJob } from "@/lib/queue";
import { ENRICH_RETRY_LIMIT, METADATA_RETRY_LIMIT, runEnrich, runMetadata, runThreads, sweepTargets } from "@/lib/jobs";

let boss: PgBoss;

async function handleMetadata([job]: Job<MetadataJob>[]) {
  const next = await runMetadata(job.data.discoveryId, { final: job.retryCount >= METADATA_RETRY_LIMIT });
  if (next === "enrich") {
    await boss.send(QUEUES.enrich, { discoveryId: job.data.discoveryId } satisfies EnrichJob, { singletonKey: job.data.discoveryId });
  }
}

async function handleEnrich([job]: Job<EnrichJob>[]) {
  await runEnrich(job.data.discoveryId, { final: job.retryCount >= ENRICH_RETRY_LIMIT });
}

async function handleThreads([job]: Job<ThreadsJob>[]) {
  await runThreads(job.data);
}

async function main() {
  process.env.UNFOLD_WORKER = "1";
  boss = new PgBoss({ connectionString: env().DATABASE_URL, max: 5 });
  boss.on("error", (err) => console.error("[pg-boss]", err));
  await boss.start();

  await boss.createQueue(QUEUES.metadata, {
    policy: "stately",
    retryLimit: METADATA_RETRY_LIMIT,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 60,
  });

  await boss.createQueue(QUEUES.enrich, {
    policy: "stately",
    retryLimit: ENRICH_RETRY_LIMIT,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 180,
  });

  await boss.createQueue(QUEUES.threads, { policy: "singleton", retryLimit: 1, expireInSeconds: 600 });
  // Nightly clustering; each user is skipped if their library hasn't changed.
  await boss.schedule(QUEUES.threads, process.env.THREADS_CRON ?? "0 3 * * *", {}, { tz: process.env.THREADS_TZ ?? "UTC" });

  await boss.work<MetadataJob>(QUEUES.metadata, { batchSize: 1, localConcurrency: 4 }, handleMetadata);
  // Embedding runs on this machine's CPU; two at a time keeps the worker light.
  await boss.work<EnrichJob>(QUEUES.enrich, { batchSize: 1, localConcurrency: 2 }, handleEnrich);
  await boss.work<ThreadsJob>(QUEUES.threads, { batchSize: 1 }, handleThreads);

  // Safety net: re-enqueue items stuck in `pending`, and backfill missing embeddings.
  const sweep = async () => {
    try {
      for (const t of await sweepTargets()) {
        if (t.type === "metadata" || t.type === "enrich") {
          await boss.send(QUEUES[t.type], { discoveryId: t.discoveryId }, { singletonKey: t.discoveryId });
        }
      }
    } catch (err) {
      console.error("[sweep]", err);
    }
  };
  await sweep();
  const sweepTimer = setInterval(sweep, 5 * 60_000);

  console.log("[worker] started");

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal}, stopping`);
    clearInterval(sweepTimer);
    await boss.stop({ graceful: true, timeout: 20_000 });
    await sql().end({ timeout: 5 });
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[worker] fatal", err);
  process.exit(1);
});
