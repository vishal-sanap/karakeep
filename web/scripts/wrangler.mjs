// Runs wrangler with CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE taken from
// .env.local's DATABASE_URL. Wrangler (and OpenNext's deploy step) insist on a local connection
// string for the Hyperdrive binding, even when deploying. Usage: node scripts/wrangler.mjs dev|deploy ...
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const env = { ...process.env };
if (!env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE && existsSync(".env.local")) {
  const url = /^DATABASE_URL=(.+)$/m.exec(readFileSync(".env.local", "utf8"))?.[1]?.trim();
  if (url) env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = url;
}
const r = spawnSync("npx", ["wrangler", ...process.argv.slice(2)], { stdio: "inherit", shell: true, env });
process.exit(r.status ?? 1);
