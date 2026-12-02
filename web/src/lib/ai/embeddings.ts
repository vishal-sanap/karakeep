import path from "node:path";
import type { FeatureExtractionPipeline } from "@huggingface/transformers";
import { EMBEDDING_DIM, QUERY_PREFIX } from "./embedding-shared";

/**
 * Embeddings on Node: bge-small-en-v1.5, CLS pooling, normalised.
 *
 * - With CF_ACCOUNT_ID + CF_AI_TOKEN set: Workers AI over its REST API, the same model the
 *   deployed app uses for search (used by the GitHub Actions job runner).
 * - Otherwise: locally via transformers.js (quantized ONNX, ~35 MB, downloaded once into
 *   web/.cache/models). No API, no key. Loaded lazily so CI never touches it.
 */

export * from "./embedding-shared";

/** Hugging Face id of the quantized ONNX build of bge-small-en-v1.5. */
const LOCAL_MODEL = "Xenova/bge-small-en-v1.5";
const WORKERS_AI_MODEL = "@cf/baai/bge-small-en-v1.5";
// The model reads at most 512 tokens; Workers AI rejects longer input, so stay under it.
const REMOTE_MAX_CHARS = 1800;

declare global {
  var __unfoldEmbedder: Promise<FeatureExtractionPipeline> | undefined;
}

/** Loaded lazily, once per process (survives Next dev hot reloads). */
function localEmbedder(): Promise<FeatureExtractionPipeline> {
  globalThis.__unfoldEmbedder ??= (async () => {
    const { env: hfEnv, pipeline } = await import("@huggingface/transformers");
    hfEnv.cacheDir = process.env.MODEL_CACHE_DIR ?? path.join(process.cwd(), ".cache", "models");
    return (await pipeline("feature-extraction", LOCAL_MODEL, { dtype: "q8" })) as FeatureExtractionPipeline;
  })().catch((err) => {
    globalThis.__unfoldEmbedder = undefined;
    throw err;
  });
  return globalThis.__unfoldEmbedder;
}

async function embedLocal(input: string[]): Promise<number[][]> {
  const model = await localEmbedder();
  const out = await model(input, { pooling: "cls", normalize: true });
  return out.tolist() as number[][];
}

function normalise(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

async function embedWorkersAi(input: string[], accountId: string, token: string): Promise<number[][]> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${WORKERS_AI_MODEL}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ text: input.map((t) => t.slice(0, REMOTE_MAX_CHARS)), pooling: "cls" }),
  });
  const json = (await res.json()) as { success?: boolean; result?: { data?: number[][] }; errors?: { message: string }[] };
  if (!res.ok || !json.success) {
    throw new Error(`Workers AI ${res.status}: ${json.errors?.map((e) => e.message).join("; ") ?? "request failed"}`);
  }
  return (json.result?.data ?? []).map(normalise);
}

export async function embed(texts: string[], inputType: "document" | "query"): Promise<number[][]> {
  if (texts.length === 0) return [];
  const input = inputType === "query" ? texts.map((t) => QUERY_PREFIX + t) : texts;
  const { CF_ACCOUNT_ID, CF_AI_TOKEN } = process.env;
  const vectors = CF_ACCOUNT_ID && CF_AI_TOKEN ? await embedWorkersAi(input, CF_ACCOUNT_ID, CF_AI_TOKEN) : await embedLocal(input);
  if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBEDDING_DIM)) {
    throw new Error("Unexpected embedding size");
  }
  return vectors;
}

export async function embedQuery(text: string): Promise<number[]> {
  return (await embed([text], "query"))[0];
}
