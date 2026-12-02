# Handoff

Where unfold stands as of 2 Dec 2026, and how to pick it up on another machine.

unfold is a personal library: save a link with a short "why" note, then find it again later through search, Tiles, threads and rediscovery. Everything stays on free tiers. There's no Anthropic, Voyage or other paid API; the only hosted AI is Cloudflare Workers AI (free allowance) for embeddings and for shortening very long titles.

## Run it

```sh
pnpm install
cp web/.env.example web/.env.local   # then fill in the values below
pnpm --filter web dev --port 3005    # app at http://localhost:3005
cd web && pnpm worker                # background jobs (second terminal)
```

`web/.env.local` needs these values:

| Variable | Required? | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Required | |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Required | The legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY` also works. |
| `DATABASE_URL` | Required | Supabase session pooler on port 5432, which pg-boss needs. |
| `YOUTUBE_API_KEY` | Optional | Richer YouTube metadata. |
| `MODEL_CACHE_DIR` | Optional | Where the model is cached. |
| `THREADS_CRON`, `THREADS_TZ` | Optional | Nightly thread rebuild schedule, default `0 3 * * *` UTC. |

Migrations are in `supabase/migrations/` and are already applied to the current project. Apply them in order on a fresh project.

The first search or enrich run downloads the embedding model (about 35 MB) into `web/.cache/models`, which is gitignored.

Other commands, run in `web/`:

```sh
pnpm typecheck
pnpm test
pnpm build
```

Stop the dev server before building, then delete `web/.next` afterwards. A build running alongside `next dev` corrupts it.

## What's built

**Capture**
- Paste a URL on the library page and it saves at once.
- After saving, it prompts for a why-note.
- Pasting several links offers "Import all".
- The inline Import panel takes a file or pasted text.
- Bulk export is on the Settings page in JSON, CSV, HTML and TXT.
- **From a phone, in one tap** (`/share`): the iPhone Shortcut "Save to unfold" (iCloud link in `web/src/lib/phone.ts`, offered in Settings → Save from your phone) and the Android share sheet (installed PWA) open `/share?url=…`, which saves at once using the browser's sign-in. No tokens. It only saves without asking when `Sec-Fetch-Site` is `none` or `same-origin`; a link from another website gets a Save button.
- **Edit in place:** the item page has Edit (title, why note, tags) and Delete. Hand-edited titles and tags are flagged (`title_edited`, `tags_edited`) and the jobs never overwrite them.

**Enrichment** (`web/src/lib/jobs.ts`; GitHub Actions in production, pg-boss locally)
- Fetches metadata, then readable text. YouTube uses the Data API (`YOUTUBE_API_KEY`), with links, socials and sponsor lines stripped from descriptions; without a key it falls back to oEmbed.
- Titles over 10 words are tidied, then shortened by Workers AI (`@cf/meta/llama-3.1-8b-instruct-fast`, `web/src/lib/title.ts`), else cut to 10 words.
- Writes an extractive summary and keyword tags.
- Embeds with bge-small-en-v1.5, 384-dimensional: Workers AI when `CF_ACCOUNT_ID`/`CF_AI_TOKEN` are set, otherwise locally (`Xenova/bge-small-en-v1.5`).
- Editing a note, title or tags clears `enriched_at`, so the next run re-embeds the item.

**Search**
- Hybrid search combines full-text and vector results with reciprocal rank fusion (`web/src/lib/search.ts`).
- Ctrl/Cmd+F opens it on the library page.

**Tiles** (`/tiles`)
- A WebGL grid built on OGL.
- Ctrl/Cmd+F opens a search overlay that flies to the matching tile.

**Explore** (`/explore`)
- "Bring back" shows rediscovery lists.
- Threads come from local clustering, rebuilt nightly or with "Regroup now".

**UI**
- Glass nav pill with an account menu (Profile, Settings, theme).
- Library sidebar, footer, and light and dark themes.
- Design tokens are in `web/src/app/globals.css`.

**Chrome extension** (`extension/`, v0.2.0)
- Saves through the popup, the right-click menu (page, link, or selection as the note) and Ctrl/Cmd+Shift+S.
- Authenticates with a bearer token created in Settings → Chrome extension.

See `docs/architecture.md` for more detail.

## Deploy

unfold is live on Cloudflare Workers, on the free plan, at https://unfold.karakeep.workers.dev. See `deploy/cloudflare.md`.

- **Commands** (in `web/`, with Docker Desktop running for builds): `pnpm cf:build`, `pnpm cf:dev`, `pnpm cf:deploy` and `pnpm cf:health`.
- **Search** embeds queries with Workers AI.
- **Background jobs** (metadata, summaries, tags, embeddings, threads) run in GitHub Actions (`.github/workflows/jobs.yml`). A save starts a run, and a 15-minute schedule catches anything missed.
- **CPU:** pages use 15–150 ms against the free plan's 10 ms. Normal personal use isn't cut off, but steady traffic is: a page load every 4 seconds for 15 minutes produced error 1102 on 2 Dec. Never load-test the live site, and watch `pnpm cf:health`.
- **Speed:** signed-in pages take 0.4–0.85 s, mostly round trips from the Mumbai edge to the Singapore database. Smart Placement was tried and rolled back (it never moved the Worker, and the 1102s hit during the trial).
- **Oracle:** the attempt is shelved in `deploy/oracle.md`.

## Open items

1. **GitHub's scheduled runs haven't fired yet** (the 15-minute catch-up and the 03:00 UTC threads rebuild in `jobs.yml`). Saves start their own run, so nothing is stuck, but threads only refresh via "Regroup now" until the schedule works. Check `gh run list --workflow jobs.yml --event schedule`.
2. **Occasional ~15 s page loads** show up in Cloudflare's wall-time numbers. Cause not found yet.
3. **React hydration error #418** on the live library page. Doesn't reproduce in local dev.
4. **Rotate the Supabase database password.** It was shown in a terminal on 2 Dec. Then update `web/.env.local`, the Hyperdrive config (`wrangler hyperdrive update`), the Worker secret and the GitHub secret `DATABASE_URL`.
5. **Name:** "unfold" can't get a domain, and "Karakeep" is an existing open-source bookmark manager. A new name is undecided; an own domain would also allow email-to-save.
6. **Chat bots:** Telegram (easiest) or WhatsApp (Meta Cloud API, test number for one user) to save forwarded links. Both would post to the existing token API used by the Chrome extension.
7. **Test the extension in real Chrome.** Build it with `pnpm --filter extension build`, then load or reload `extension/dist` as an unpacked extension at `chrome://extensions`. The popup was only checked in a stubbed preview. The right-click menu, badge and selection-as-note haven't been tried in real Chrome.
8. **Reminders, notifications, widgets and mobile.** A plan is drafted and needs three decisions first:
   - **Hosting:** settled. It's Cloudflare Workers, which gives web push its public HTTPS address.
   - **Reminder pace:** how often reminders go out by default.
   - **Native apps:** an Android Capacitor wrapper now, iOS once the Mac arrives in December. Store fees (Google Play $25, Apple $99/yr) only with explicit permission.
   - **Email digest:** whether to send one. It would use the free Resend tier and needs an account.

   Suggested order: web push reminders → Windows widget → Android → iOS.

## Ground rules

- **Free tier only.** Ask before anything paid.
- **Secrets:** never print secret values. Check keys by prefix or length only.
- **Ports:** ports 3000 and 3001 belong to another local project. Use port 3005 and don't kill those processes.
- **Supabase connections:** the session pooler allows 15 connections. On Windows, stop workers with `taskkill /T /F` on the whole process tree, or orphaned node processes keep holding connections.
- **Data access:** the server talks to Postgres directly, which bypasses RLS. Every query must filter by `user_id`.
- **Local config:** `.claude/launch.json` is local and stays uncommitted.
