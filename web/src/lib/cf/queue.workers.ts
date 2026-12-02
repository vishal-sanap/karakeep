import { getCloudflareContext } from "@opennextjs/cloudflare";

// Workers version of lib/queue.ts (same exports). Background jobs run in GitHub Actions
// (.github/workflows/jobs.yml): enqueueing starts a workflow run, which processes everything
// waiting, so there's nothing to send per item. One dispatch per request covers bulk imports.

export const QUEUES = {
  metadata: "discovery-metadata",
  enrich: "discovery-enrich",
  threads: "threads-build",
} as const;

export type MetadataJob = { discoveryId: string };
export type EnrichJob = { discoveryId: string };
export type ThreadsJob = { userId?: string; force?: boolean };

type Env = { GITHUB_DISPATCH_TOKEN?: string; GITHUB_REPO?: string; GITHUB_WORKFLOW?: string };
type Job = "enrich" | "threads";

const dispatched = new WeakMap<object, Set<Job>>();

async function dispatch(job: Job): Promise<void> {
  const { env, ctx } = getCloudflareContext();
  const { GITHUB_DISPATCH_TOKEN: token, GITHUB_REPO: repo, GITHUB_WORKFLOW: workflow = "jobs.yml" } = env as Env;
  if (!token || !repo) throw new Error("GitHub dispatch is not configured (GITHUB_DISPATCH_TOKEN, GITHUB_REPO)");

  const sent = dispatched.get(ctx) ?? new Set<Job>();
  if (sent.has(job)) return;
  sent.add(job);
  dispatched.set(ctx, sent);

  const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "unfold-worker",
      "content-type": "application/json",
    },
    body: JSON.stringify({ ref: "main", inputs: { job } }),
  });
  if (!res.ok) {
    sent.delete(job);
    throw new Error(`GitHub dispatch failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
}

// Metadata and enrichment are one workflow job; the run picks up every waiting item.
export const enqueueMetadata = (_discoveryId: string) => dispatch("enrich");
export const enqueueEnrich = (_discoveryId: string) => dispatch("enrich");
export const enqueueThreadBuild = (_userId: string) => dispatch("threads");
