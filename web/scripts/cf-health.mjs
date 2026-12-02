// Health check for the deployed Worker: requests, errors, CPU-limit hits and CPU time.
// Usage (in web/):  node scripts/cf-health.mjs [days=7]
// Uses wrangler's login (run `pnpm exec wrangler login` once). Reads nothing secret from the app.
import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRIPT = "unfold";
const FREE_CPU_MS = 10;
const days = Number(process.argv[2] ?? 7);

// `wrangler whoami` refreshes the OAuth token if it has expired, and tells us the account.
const who = execSync("npx wrangler whoami", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const account = /│\s*.+?\s*│\s*([0-9a-f]{32})\s*│/.exec(who)?.[1];
if (!account) throw new Error("Not logged in. Run: pnpm exec wrangler login");

const candidates = [
  path.join(process.env.APPDATA ?? "", "xdg.config", ".wrangler", "config", "default.toml"),
  path.join(os.homedir(), ".config", ".wrangler", "config", "default.toml"),
  path.join(os.homedir(), ".wrangler", "config", "default.toml"),
];
const configFile = candidates.find((f) => existsSync(f));
const token = configFile && /^oauth_token\s*=\s*"([^"]+)"/m.exec(readFileSync(configFile, "utf8"))?.[1];
if (!token) throw new Error("No wrangler OAuth token found. Run: pnpm exec wrangler login");

const until = new Date();
const since = new Date(until.getTime() - days * 86_400_000);
const query = `query($acc: String!, $since: Time!, $until: Time!) {
  viewer { accounts(filter: { accountTag: $acc }) {
    byStatus: workersInvocationsAdaptive(limit: 20, filter: { scriptName: "${SCRIPT}", datetime_geq: $since, datetime_leq: $until }) {
      dimensions { status } sum { requests errors }
    }
    overall: workersInvocationsAdaptive(limit: 1, filter: { scriptName: "${SCRIPT}", datetime_geq: $since, datetime_leq: $until }) {
      sum { requests errors }
      quantiles { cpuTimeP50 cpuTimeP75 cpuTimeP90 cpuTimeP99 wallTimeP50 }
    }
    byDay: workersInvocationsAdaptive(limit: 60, orderBy: [date_ASC], filter: { scriptName: "${SCRIPT}", datetime_geq: $since, datetime_leq: $until }) {
      dimensions { date } sum { requests errors } quantiles { cpuTimeP50 cpuTimeP99 }
    }
  } }
}`;

const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: JSON.stringify({ query, variables: { acc: account, since: since.toISOString(), until: until.toISOString() } }),
});
const json = await res.json();
if (json.errors?.length) throw new Error(JSON.stringify(json.errors));
const acc = json.data.viewer.accounts[0];

const ms = (us) => (us == null ? "-" : `${(us / 1000).toFixed(1)} ms`);
const o = acc.overall[0];
console.log(`unfold on Cloudflare, last ${days} day(s)\n`);
if (!o) {
  console.log("No requests in this period.");
  process.exit(0);
}
console.log(`Requests: ${o.sum.requests}   Errors: ${o.sum.errors}`);
console.log(`CPU per request: median ${ms(o.quantiles.cpuTimeP50)}, P75 ${ms(o.quantiles.cpuTimeP75)}, P90 ${ms(o.quantiles.cpuTimeP90)}, P99 ${ms(o.quantiles.cpuTimeP99)}  (free plan: ${FREE_CPU_MS} ms)`);

console.log("\nBy outcome:");
for (const s of acc.byStatus) console.log(`  ${s.dimensions.status.padEnd(22)} ${s.sum.requests}`);

console.log("\nBy day:");
for (const d of acc.byDay) {
  console.log(`  ${d.dimensions.date}  ${String(d.sum.requests).padStart(5)} req  ${String(d.sum.errors).padStart(3)} err  CPU median ${ms(d.quantiles.cpuTimeP50)}, P99 ${ms(d.quantiles.cpuTimeP99)}`);
}

const limited = acc.byStatus.find((s) => s.dimensions.status === "exceededResources")?.sum.requests ?? 0;
console.log(
  limited > 0
    ? `\n!! ${limited} request(s) were cut off for exceeding the CPU limit (error 1102). Time to revisit the plan.`
    : "\nNo requests were cut off for CPU. The free plan is holding.",
);
