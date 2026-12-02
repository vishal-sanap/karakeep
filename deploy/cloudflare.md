# unfold on Cloudflare Workers (free plan)

**Live:** https://unfold.karakeep.workers.dev

The Next.js app runs on Cloudflare Workers through the OpenNext adapter. The database stays on Supabase, reached through Hyperdrive, which keeps database connections open between requests.

## How it fits together

- **Pages, sign-in, the API and search** run on the Worker. Search embeds the query with **Workers AI** (`@cf/baai/bge-small-en-v1.5`, CLS pooling).
- **Background jobs** run in **GitHub Actions** (`.github/workflows/jobs.yml`). They cover link metadata, summaries, tags, embeddings and nightly threads. On the free plan, Cloudflare cut off queue jobs for CPU: a job needs about 50 ms against the 10 ms limit.
  - Saving a link makes the Worker start a run (`workflow_dispatch`). The run handles everything waiting, so a saved link is usually enriched within about a minute.
  - A schedule every 15 minutes catches anything missed. Threads rebuild at 03:00 UTC.
  - The runner is `web/src/worker/run-once.ts`. It embeds through the Workers AI REST API, the same model search uses, and shortens titles over 10 words with `@cf/meta/llama-3.1-8b-instruct-fast`. Both are a few neurons per item, well inside the free 10,000 a day.
- On Workers, three modules are swapped for the versions in `web/src/lib/cf/` (see `next.config.ts`): the fetcher, embeddings and "queue". The queue version dispatches the workflow.
- **Hyperdrive** points at Supabase's **session** pooler (port 5432) and is capped at 6 origin connections (`--origin-connection-limit 6`), so it can't fill the 15-slot pool that local development shares. Don't use the transaction pooler (6543): Hyperdrive queries through it hang and time out.

### Secrets

| Where | Name | What |
|---|---|---|
| Worker (`wrangler secret put`) | `DATABASE_URL` | Supabase connection string, used for env validation |
| | `ALLOWED_EMAILS` | Who may sign in |
| | `GITHUB_DISPATCH_TOKEN` | Fine-grained GitHub token: this repo only, **Actions: read and write** |
| GitHub (`gh secret set`) | `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Same values as `.env.local` |
| | `CF_ACCOUNT_ID` | Cloudflare account id |
| | `CF_AI_TOKEN` | Cloudflare API token with **Workers AI: Read** and **Edit** only |
| | `YOUTUBE_API_KEY` | Optional. Set. Without it, YouTube titles come from oEmbed and there's no description; scraping from GitHub's runners only gets a consent page. |

`GITHUB_REPO` and `GITHUB_WORKFLOW` are plain vars in `wrangler.jsonc`.

## Commands

Run these in `web/`. Docker Desktop must be running for builds.

| Command | What it does |
|---|---|
| `pnpm cf:build` | Builds the Worker on Linux inside Docker, writing `.open-next`. OpenNext's build is unreliable on Windows. |
| `pnpm cf:dev` | Runs the last build locally in the Workers runtime at http://localhost:8787. Settings come from `.dev.vars`, which has the same keys as `.env.local` and is gitignored. |
| `pnpm cf:deploy` | Builds, then deploys to Cloudflare. |
| `pnpm cf:health [days]` | Shows requests, errors, CPU-limit hits and CPU time. |

The build keeps only `NEXT_PUBLIC_*` values from the env files, because OpenNext bakes env files into the bundle. Server secrets live in Cloudflare:

```sh
pnpm exec wrangler secret put DATABASE_URL     # also needed by env validation
pnpm exec wrangler secret put ALLOWED_EMAILS
pnpm exec wrangler secret put YOUTUBE_API_KEY  # optional
```

## Setup from scratch

1. **Create a Cloudflare account,** then run `pnpm exec wrangler login`.
2. **Pick a `workers.dev` subdomain.** Go to Workers & Pages → Subdomain. This account uses `karakeep`.
3. **Create the Hyperdrive config.** Run `pnpm exec wrangler hyperdrive create unfold-db --connection-string="<session pooler URL, port 5432>" --origin-connection-limit 6`, then put its id in `wrangler.jsonc`.
4. **Add the secrets** with the commands above, then deploy with `pnpm cf:deploy`.
5. **Configure Supabase.** Under Authentication → URL Configuration, add `https://unfold.karakeep.workers.dev/**` to the redirect URLs, and turn off new sign-ups.
6. **Set up background jobs.** Add the GitHub secrets and `GITHUB_DISPATCH_TOKEN` from the table above. To run a job by hand, use Actions → jobs → Run workflow, or run `gh workflow run jobs.yml -f job=enrich`.

## The free-plan CPU limit, and why we're monitoring it

The free plan allows **10 ms of CPU per request**. Waiting on the database or the network doesn't count.

The first measurement came from 111 requests on 2 Dec 2026:
- **Median** 20 ms
- **P90** 152 ms
- **P99** 232 ms

That's over the limit, and normal personal use hasn't been cut off. **Steady traffic is:** on 2 Dec, a page load every 4 seconds for about 15 minutes produced 40 requests with error 1102, and the library page failed on every load for a few minutes. So never load-test or warm the live site. We're staying on the free plan and watching for it.

**Smart Placement** (`"placement": { "mode": "smart" }`) was tried on 2 Dec to run the Worker next to the Singapore database instead of at the Mumbai edge. It never moved the Worker (`cf-placement: local-BOM` throughout), and the 1102s above happened during the trial, so it was removed. Signed-in pages take 0.4–0.85 s, mostly database and auth round trips from Mumbai to Singapore. Moving Supabase to Mumbai would cut that, but it means migrating the database.

Run `pnpm cf:health` every few days. If it reports **exceededResources** requests (which users see as error 1102), choose between these:
- **Workers Paid,** at $5 a month with 30 s of CPU per request. This needs your OK first.
- **A static front end with a small API Worker.** This fits the free plan.
- **A Cloudflare Tunnel from a home machine.**
