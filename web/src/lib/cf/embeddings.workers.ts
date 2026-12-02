// Workers version of lib/ai/embeddings.ts (same exports). Local ONNX can't run on Workers;
// until embeddings move to Workers AI, embedding calls fail and search falls back to full-text.
export * from "../ai/embedding-shared";

export async function embed(_texts: string[], _inputType: "document" | "query"): Promise<number[][]> {
  throw new Error("Embeddings are not available on Workers yet");
}

export async function embedQuery(text: string): Promise<number[]> {
  return (await embed([text], "query"))[0];
}
