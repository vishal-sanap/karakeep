// Builds the Cloudflare Worker on Linux inside Docker (OpenNext's build isn't reliable on Windows),
// then writes web/.open-next for `wrangler dev` / `wrangler deploy` to use on the host.
// Usage: node scripts/cf-docker.mjs   (Docker Desktop must be running)
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";

const web = process.cwd();
const repo = path.dirname(web);
const out = path.join(web, ".open-next");
mkdirSync(out, { recursive: true });

const r = spawnSync(
  "docker",
  [
    "run", "--rm",
    "-v", `${repo}:/src:ro`,
    "-v", `${out}:/out`,
    "-v", "unfold_pnpm_store:/pnpm-store",
    "node:22-bookworm",
    "bash", "/src/web/scripts/cf-build-in-docker.sh",
  ],
  { stdio: "inherit" },
);
process.exit(r.status ?? 1);
