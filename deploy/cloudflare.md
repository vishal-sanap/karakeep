# unfold on Cloudflare Workers (free plan)

**Live:** https://unfold.karakeep.workers.dev

The Next.js app runs on Cloudflare Workers through the OpenNext adapter. The database stays on Supabase, reached through Hyperdrive, which keeps database connections open between requests.

## What works and what doesn't yet

| Works on Workers | Not yet (still Node-only) |
|---|---|
| Sign-in, library, Tiles, Explore, item pages, profile, settings | **Search similarity.** Search falls back to full-text until embeddings move to Workers AI. |
| Saving links (web, extension), import, export | **Enrichment** (title, summary, tags) after a save. Needs the queue moved to Cloudflare Queues. |
| Image proxy, extension API | **Nightly threads.** To move to a scheduled GitHub Actions job. |

On Workers, three modules are swapped for Workers versions in `web/src/lib/cf/` (see `next.config.ts`): the fetcher, embeddings and the queue.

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
3. **Create the Hyperdrive config.** Run `pnpm exec wrangler hyperdrive create unfold-db --connection-string="<session pooler URL>"`, then put its id in `wrangler.jsonc`.
4. **Add the secrets** with the commands above, then deploy with `pnpm cf:deploy`.
5. **Configure Supabase.** Under Authentication → URL Configuration, add `https://unfold.karakeep.workers.dev/**` to the redirect URLs, and turn off new sign-ups.

## The free-plan CPU limit, and why we're monitoring it

The free plan allows **10 ms of CPU per request**. Waiting on the database or the network doesn't count.

The first measurement came from 111 requests on 2 Dec 2026:
- **Median** 20 ms
- **P90** 152 ms
- **P99** 232 ms

That's over the limit, but Cloudflare cut off none of these requests. We're staying on the free plan and watching for it.

Run `pnpm cf:health` every few days. If it reports **exceededResources** requests (which users see as error 1102), choose between these:
- **Workers Paid,** at $5 a month with 30 s of CPU per request. This needs your OK first.
- **A static front end with a small API Worker.** This fits the free plan.
- **A Cloudflare Tunnel from a home machine.**
