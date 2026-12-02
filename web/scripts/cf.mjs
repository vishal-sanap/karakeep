// Runs an opennextjs-cloudflare command with UNFOLD_TARGET=cloudflare, which makes next.config
// swap Node-only modules (local ONNX embeddings, pg-boss, the DNS-pinned fetcher) for Workers versions.
// Usage: node scripts/cf.mjs build | preview | deploy
import { spawnSync } from "node:child_process";
const args = process.argv.slice(2);
const r = spawnSync("opennextjs-cloudflare", args, {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, UNFOLD_TARGET: "cloudflare" },
});
process.exit(r.status ?? 1);
