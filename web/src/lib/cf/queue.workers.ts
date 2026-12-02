// Workers version of lib/queue.ts (same exports). pg-boss needs a long-running process;
// until jobs move to Cloudflare Queues, enqueueing fails and callers log it.
export const QUEUES = {
  metadata: "discovery-metadata",
  enrich: "discovery-enrich",
  threads: "threads-build",
} as const;

export type MetadataJob = { discoveryId: string };
export type EnrichJob = { discoveryId: string };
export type ThreadsJob = { userId?: string; force?: boolean };

const unavailable = () => Promise.reject(new Error("Background jobs are not available on Workers yet"));

export const enqueueMetadata = (_discoveryId: string) => unavailable();
export const enqueueEnrich = (_discoveryId: string) => unavailable();
export const enqueueThreadBuild = (_userId: string) => unavailable();
