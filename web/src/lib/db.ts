import postgres from "postgres";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { env } from "./env";

declare global {
  var __unfoldSql: postgres.Sql | undefined;
}

/**
 * Direct Postgres connection (bypasses RLS). Every query touching user data
 * MUST filter by user_id; keep those queries in `discoveries.ts` / `tokens.ts`.
 *
 * Use the Supabase *session* pooler or direct connection (port 5432).
 * `prepare: false` keeps it compatible with the transaction pooler too.
 *
 * On Cloudflare Workers a connection can't be shared between requests, so each
 * request gets its own client (through Hyperdrive when it's bound, which pools for us).
 */
const isWorkers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
const perRequest = new WeakMap<object, postgres.Sql>();

type CfEnv = { HYPERDRIVE?: { connectionString: string } };

function workersSql(): postgres.Sql {
  const { env: bindings, ctx } = getCloudflareContext();
  let client = perRequest.get(ctx);
  if (!client) {
    const url = (bindings as CfEnv).HYPERDRIVE?.connectionString ?? env().DATABASE_URL;
    client = postgres(url, { prepare: false, max: 3, idle_timeout: 5 });
    perRequest.set(ctx, client);
  }
  return client;
}

export function sql(): postgres.Sql {
  if (isWorkers) return workersSql();
  if (!globalThis.__unfoldSql) {
    globalThis.__unfoldSql = postgres(env().DATABASE_URL, {
      prepare: false,
      max: process.env.UNFOLD_WORKER ? 5 : 3,
      idle_timeout: 20,
    });
  }
  return globalThis.__unfoldSql;
}
