/**
 * Embedding helpers shared by every runtime (Node with local ONNX, Workers).
 * The model and dimension are pinned by the database column (vector(384));
 * changing either needs a migration + re-embed.
 */
/**
 * Stored in discovery.embedding_model. Runtime-neutral: Node runs it locally (ONNX, q8),
 * Workers runs it on Workers AI; both use CLS pooling and normalised vectors.
 */
export const EMBEDDING_MODEL = "bge-small-en-v1.5";
export const EMBEDDING_DIM = 384;

// bge retrieval: queries get this instruction prefix, documents don't.
export const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

/** pgvector text form, e.g. "[0.1,0.2]". Pass as a parameter and cast with ::vector. */
export const toPgVector = (v: number[]) => `[${v.join(",")}]`;

/** Characters of page text added to the embedding input (not stored). The model reads ~512 tokens. */
export const EMBED_BODY_CHARS = 1500;

/** What gets embedded for a discovery: everything the user might later describe it by. */
export function embeddingText(d: {
  title: string | null;
  summary: string | null;
  tags: string[];
  why_note: string | null;
  domain: string | null;
  original_url: string;
  body?: string | null;
}): string {
  return [
    d.title ?? d.original_url,
    d.why_note ? `Why I saved it: ${d.why_note}` : null,
    d.summary,
    d.tags.length ? `Topics: ${d.tags.join(", ")}` : null,
    d.domain ? `Source: ${d.domain}` : null,
    d.body ? d.body.slice(0, EMBED_BODY_CHARS) : null,
  ]
    .filter(Boolean)
    .join("\n");
}
