import { getCloudflareContext } from "@opennextjs/cloudflare";
import { EMBEDDING_DIM, QUERY_PREFIX } from "../ai/embedding-shared";

// Workers version of lib/ai/embeddings.ts (same exports): bge-small-en-v1.5 on Workers AI,
// with CLS pooling to match the local ONNX model. Free plan: 10,000 neurons/day.
export * from "../ai/embedding-shared";

const MODEL = "@cf/baai/bge-small-en-v1.5";
// The model reads at most 512 tokens; keep inputs comfortably under that.
const MAX_CHARS = 1800;

type Ai = { run(model: string, input: unknown): Promise<{ data?: number[][] }> };

function normalise(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

export async function embed(texts: string[], inputType: "document" | "query"): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = (getCloudflareContext().env as { AI?: Ai }).AI;
  if (!ai) throw new Error("Workers AI binding (AI) is not configured");
  const text = texts.map((t) => (inputType === "query" ? QUERY_PREFIX + t : t).slice(0, MAX_CHARS));
  const out = await ai.run(MODEL, { text, pooling: "cls" });
  const vectors = (out.data ?? []).map(normalise);
  if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBEDDING_DIM)) {
    throw new Error("Unexpected embedding shape from Workers AI");
  }
  return vectors;
}

export async function embedQuery(text: string): Promise<number[]> {
  return (await embed([text], "query"))[0];
}
